// 4 FFE + 2 DFE, one signed multiplier. A new transaction can enter
// every six advancing edges. Samples are Q8 and coefficients are Q14.
`default_nettype none
module folded_equalizer(
  input wire clk, rst_n,
  input wire in_valid,
  output wire in_ready,
  input wire signed [15:0] in_sample,
  input wire [1:0] in_reference_gray,
  input wire [63:0] in_ffe_taps,
  input wire [31:0] in_dfe_taps,
  output wire out_valid,
  input wire out_ready,
  output wire signed [17:0] out_equalized,
  output wire [1:0] out_gray, out_bit_errors,
  output wire out_arithmetic_saturated
);
  reg [2:0] phase;
  reg [8:0] tokens;
  reg [47:0] forward_tail;
  reg [31:0] feedback;
  reg [1:0] ref_in, ref_delayed;
  reg signed [15:0] x0, x1, x2, x3, d1, d2;
  reg signed [15:0] sample, weight;
  reg signed [31:0] product;
  reg signed [35:0] accumulator;
  reg signed [21:0] rounded;

  assign in_ready = rst_n && phase == 0;
  assign out_valid = rst_n && tokens[8];
  assign out_arithmetic_saturated = rounded < -131072 || rounded > 131071;
  assign out_equalized = out_arithmetic_saturated ?
      (rounded[21] ? 18'h20000 : 18'h1ffff) : rounded[17:0];
  assign out_gray = out_equalized < -512 ? 2'b00 : out_equalized < 0 ? 2'b01 :
                    out_equalized < 512 ? 2'b11 : 2'b10;
  wire [1:0] delta = out_gray ^ ref_delayed;
  assign out_bit_errors = {1'b0, delta[0]} + delta[1];

  always @(posedge clk) begin
    if (!rst_n) begin
      phase <= 0;
      tokens <= 0;
      x1 <= 0; x2 <= 0; x3 <= 0;
      d1 <= 0; d2 <= 0;
    end else if (!out_valid || out_ready) begin
      // Output is due only in phase 3. Backpressure freezes both symbols
      // in flight, including the uncommitted sample and decision histories.
      tokens <= {tokens[7:0], in_ready && in_valid};
      if (phase == 5) phase <= 0;
      else if (phase != 0 || in_valid || |tokens) phase <= phase + 1'b1;

      case (phase)
        0: begin
          x0 <= in_sample;
          sample <= in_sample;
          weight <= in_ffe_taps[15:0];
          forward_tail <= in_ffe_taps[63:16];
          feedback <= in_dfe_taps;
          ref_in <= in_reference_gray;
        end
        1: begin sample <= x1; weight <= forward_tail[15:0]; end
        2: begin sample <= x2; weight <= forward_tail[31:16]; end
        3: begin
          sample <= x3; weight <= forward_tail[47:32];
          if (tokens[2]) begin
            x3 <= x2; x2 <= x1; x1 <= x0;
          end
          if (tokens[8]) begin
            d2 <= d1;
            case (out_gray)
              0: d1 <= -768;
              1: d1 <= -256;
              3: d1 <= 256;
              2: d1 <= 768;
            endcase
          end
        end
        4: begin sample <= d1; weight <= feedback[15:0]; end
        5: begin
          sample <= d2; weight <= feedback[31:16];
          ref_delayed <= ref_in;
        end
      endcase
      product <= sample * weight;
      // The product arrives two edges after operand selection. The last
      // two subtractions overlap the next symbol's first two multiplies.
      case (phase)
        0,1: accumulator <= accumulator - product;
        2: begin
          accumulator <= product;
          // Signed half steps round away from zero, even at -0.5 LSB.
          rounded <= (accumulator + (accumulator[35] ? 36'sd8191 : 36'sd8192)) >>> 14;
        end
        3,4,5: accumulator <= accumulator + product;
      endcase
    end
  end
endmodule
`default_nettype wire
