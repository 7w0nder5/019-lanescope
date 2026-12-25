// Bring-up wrapper. The stream core never reads the replay ROM directly.
module experiment(input wire clk, input wire run, output wire valid, output wire [31:0] result);
  reg [17:0] events [0:2047];
  initial $readmemh("events.hex", events);
  reg [17:0] stimulus;
  reg [11:0] issued, retired;
  `include "taps.vh"

  wire ready, complete, saturated;
  wire [1:0] gray, errors;
  wire signed [17:0] q8;
  wire offer = run && !issued[11];
  wire accept = offer && ready;
  folded_equalizer stream(
    .clk(clk), .rst_n(run), .in_valid(offer), .in_ready(ready),
    .in_sample(stimulus[15:0]), .in_reference_gray(stimulus[17:16]),
    .in_ffe_taps(FFE), .in_dfe_taps(DFE), .out_ready(1'b1), .out_valid(complete),
    .out_equalized(q8), .out_gray(gray), .out_bit_errors(errors),
    .out_arithmetic_saturated(saturated));

  assign result = {9'd0, saturated, errors, gray, q8};
  assign valid = complete && retired[10];
  always @(posedge clk) begin
    stimulus <= events[!run ? 11'd0 : issued[10:0] + accept];
    if (!run) begin
      issued <= 0;
      retired <= 0;
    end else begin
      if (accept) issued <= issued + 1'b1;
      if (complete) retired <= retired + 1'b1;
    end
  end

`ifdef CHECK_PARALLEL
  wire [1:0] reference_gray, reference_errors;
  wire signed [17:0] reference_q8;
  wire reference_saturated, reference_valid;
  lanescope_pam4_equalizer reference(
    .clk(clk), .rst_n(run), .in_valid(accept), .out_ready(1'b1), .out_valid(reference_valid),
    .in_sample(stimulus[15:0]), .in_reference_gray(stimulus[17:16]),
    .in_ffe_taps(FFE), .in_dfe_taps(DFE),
    .out_equalized(reference_q8), .out_gray(reference_gray),
    .out_bit_errors(reference_errors), .out_arithmetic_saturated(reference_saturated));
  reg [22:0] expected [0:1];
  reg [11:0] written;
  always @(posedge clk) begin
    if (!run) written <= 0;
    else begin
      if (reference_valid) begin
        expected[written[0]] <= {reference_saturated,reference_errors,reference_gray,reference_q8};
        written <= written + 1'b1;
      end
      if (complete && (written <= retired || result[22:0] !== expected[retired[0]]))
        $fatal(1, "parallel and folded designs differ at symbol %d", retired);
    end
  end
`endif
endmodule
