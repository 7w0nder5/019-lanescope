// One input every ten clocks. A single registered multiplier serves
// the four forward and two feedback taps. Q8 samples, Q14 coefficients.
module experiment(input wire clk, input wire run, output wire valid, output wire [31:0] result);
  reg [17:0] events [0:2047];
  initial $readmemh("events.hex", events);
  reg [17:0] stimulus;
  reg [10:0] index;
  reg [3:0] phase;
  reg signed [15:0] x1, x2, x3, d1, d2;
  reg signed [15:0] sample, weight;
  reg signed [31:0] product;
  reg signed [35:0] accumulator;
  reg signed [21:0] rounded;
  `include "taps.vh"

  wire saturated = rounded < -131072 || rounded > 131071;
  wire signed [17:0] q8 = saturated ?
      (rounded[21] ? 18'h20000 : 18'h1ffff) : rounded[17:0];
  wire [1:0] gray = q8 < -512 ? 2'b00 : q8 < 0 ? 2'b01 : q8 < 512 ? 2'b11 : 2'b10;
  wire [1:0] delta = gray ^ stimulus[17:16];
  wire [1:0] errors = {1'b0, delta[0]} + delta[1];
  assign result = {9'd0, saturated, errors, gray, q8};
  assign valid = run && phase == 9 && index[10];

  always @(posedge clk) begin
    // Fetch the next symbol only after committing the present decision.
    stimulus <= events[!run ? 11'd0 : phase == 9 ? index + 11'd1 : index];
    if (!run) begin
      phase <= 0;
      index <= 0;
      x1 <= 0; x2 <= 0; x3 <= 0; d1 <= 0; d2 <= 0;
    end else begin
      phase <= phase == 9 ? 0 : phase + 1'b1;
      case (phase)
        0: begin sample <= stimulus[15:0]; weight <= FFE[15:0]; end
        1: begin sample <= x1; weight <= FFE[31:16]; end
        2: begin sample <= x2; weight <= FFE[47:32]; end
        3: begin sample <= x3; weight <= FFE[63:48]; end
        4: begin sample <= d1; weight <= DFE[15:0]; end
        5: begin sample <= d2; weight <= DFE[31:16]; end
        default: begin sample <= 0; weight <= 0; end
      endcase
      product <= sample * weight;
      // The 36-bit sum can hold all six signed products without truncation.
      case (phase)
        2: accumulator <= product;
        3,4,5: accumulator <= accumulator + product;
        6,7: accumulator <= accumulator - product;
        // Arithmetic shift rounds down. Subtract one from the negative
        // half-step bias to break an exact tie away from zero.
        8: rounded <= (accumulator + (accumulator[35] ? 36'sd8191 : 36'sd8192)) >>> 14;
        9: begin
          index <= index + 1'b1;
          x3 <= x2; x2 <= x1; x1 <= stimulus[15:0];
          d2 <= d1;
          case (gray)
            0: d1 <= -768;
            1: d1 <= -256;
            3: d1 <= 256;
            2: d1 <= 768;
          endcase
        end
      endcase
    end
  end

`ifdef CHECK_PARALLEL
  wire [1:0] reference_gray, reference_errors;
  wire signed [17:0] reference_q8;
  wire reference_saturated;
  lanescope_pam4_equalizer reference(
    .clk(clk), .rst_n(run), .in_valid(run && phase == 0), .out_ready(phase == 9),
    .in_sample(stimulus[15:0]), .in_reference_gray(stimulus[17:16]),
    .in_ffe_taps(FFE), .in_dfe_taps(DFE),
    .out_equalized(reference_q8), .out_gray(reference_gray),
    .out_bit_errors(reference_errors), .out_arithmetic_saturated(reference_saturated));
  always @(posedge clk) if (run && phase == 9 &&
      result !== {9'd0, reference_saturated, reference_errors, reference_gray, reference_q8})
    $fatal(1, "parallel and serial designs differ at symbol %d", index);
`endif
endmodule
