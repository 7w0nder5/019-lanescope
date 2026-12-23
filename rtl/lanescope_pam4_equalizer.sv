`default_nettype none
module lanescope_pam4_equalizer #(
  parameter integer SAMPLE_W=16,
  parameter integer COEFF_W=16,
  parameter integer COEFF_FRAC=14,
  parameter integer OUTPUT_W=18,
  parameter integer COUNT_W=32
)(
  input  wire clk,
  input  wire rst_n,
  input  wire in_valid,
  output wire in_ready,
  input  wire signed [SAMPLE_W-1:0] in_sample,
  input  wire [1:0] in_reference_gray,
  input  wire [4*COEFF_W-1:0] in_ffe_taps,
  input  wire [2*COEFF_W-1:0] in_dfe_taps,
  output reg out_valid,
  input  wire out_ready,
  output reg signed [OUTPUT_W-1:0] out_equalized,
  output reg signed [SAMPLE_W-1:0] out_level,
  output reg [1:0] out_gray,
  output reg out_symbol_error,
  output reg [1:0] out_bit_errors,
  output reg [COUNT_W-1:0] out_accepted_count,
  output reg [COUNT_W-1:0] out_symbol_error_count,
  output reg [COUNT_W-1:0] out_bit_error_count,
  output reg out_arithmetic_saturated
);
localparam integer FFE_TAPS=4;
localparam integer DFE_TAPS=2;
localparam integer PRODUCT_W=SAMPLE_W+COEFF_W;
localparam integer ACC_W=PRODUCT_W+8;
localparam signed [ACC_W-1:0] ROUND_BIAS=(1<<(COEFF_FRAC-1));
localparam signed [ACC_W-1:0] OUTPUT_MAX=(1<<(OUTPUT_W-1))-1;
localparam signed [ACC_W-1:0] OUTPUT_MIN=-(1<<(OUTPUT_W-1));
localparam signed [OUTPUT_W-1:0] THRESHOLD_LOW=-512;
localparam signed [OUTPUT_W-1:0] THRESHOLD_HIGH=512;
localparam [COUNT_W-1:0] COUNT_MAX={COUNT_W{1'b1}};

reg signed [SAMPLE_W-1:0] sample_history [0:FFE_TAPS-2];
reg signed [SAMPLE_W-1:0] decision_history [0:DFE_TAPS-1];

assign in_ready=!out_valid || out_ready;

function automatic [COUNT_W-1:0] count_add;
  input [COUNT_W-1:0] value;
  input [1:0] increment;
  reg [COUNT_W:0] expanded;
  begin
    expanded={1'b0,value}+increment;
    count_add=expanded[COUNT_W] ? COUNT_MAX : expanded[COUNT_W-1:0];
  end
endfunction

integer index;
reg signed [ACC_W-1:0] accumulator_comb;
reg signed [ACC_W-1:0] extended_product;
reg signed [ACC_W-1:0] magnitude_comb;
reg signed [ACC_W-1:0] rounded_comb;
reg signed [SAMPLE_W-1:0] sample_comb;
reg signed [COEFF_W-1:0] coefficient_comb;
reg signed [PRODUCT_W-1:0] product_comb;
reg signed [OUTPUT_W-1:0] equalized_comb;
reg signed [SAMPLE_W-1:0] level_comb;
reg [1:0] gray_comb;
reg symbol_error_comb;
reg [1:0] bit_errors_comb;
reg arithmetic_saturated_comb;
reg [1:0] gray_difference;

always @* begin
  accumulator_comb={ACC_W{1'b0}};
  extended_product={ACC_W{1'b0}};
  sample_comb={SAMPLE_W{1'b0}};
  coefficient_comb={COEFF_W{1'b0}};
  product_comb={PRODUCT_W{1'b0}};
  for(index=0;index<FFE_TAPS;index=index+1) begin
    if(index==0) sample_comb=in_sample;
    else sample_comb=sample_history[index-1];
    coefficient_comb=$signed(in_ffe_taps[index*COEFF_W +: COEFF_W]);
    product_comb=sample_comb*coefficient_comb;
    extended_product={{(ACC_W-PRODUCT_W){product_comb[PRODUCT_W-1]}},product_comb};
    accumulator_comb=accumulator_comb+extended_product;
  end
  for(index=0;index<DFE_TAPS;index=index+1) begin
    sample_comb=decision_history[index];
    coefficient_comb=$signed(in_dfe_taps[index*COEFF_W +: COEFF_W]);
    product_comb=sample_comb*coefficient_comb;
    extended_product={{(ACC_W-PRODUCT_W){product_comb[PRODUCT_W-1]}},product_comb};
    accumulator_comb=accumulator_comb-extended_product;
  end

  if(accumulator_comb<0) begin
    magnitude_comb=-accumulator_comb;
    rounded_comb=-((magnitude_comb+ROUND_BIAS)>>>COEFF_FRAC);
  end else begin
    magnitude_comb=accumulator_comb;
    rounded_comb=(accumulator_comb+ROUND_BIAS)>>>COEFF_FRAC;
  end

  arithmetic_saturated_comb=1'b0;
  if(rounded_comb>OUTPUT_MAX) begin
    equalized_comb=OUTPUT_MAX[OUTPUT_W-1:0];
    arithmetic_saturated_comb=1'b1;
  end else if(rounded_comb<OUTPUT_MIN) begin
    equalized_comb=OUTPUT_MIN[OUTPUT_W-1:0];
    arithmetic_saturated_comb=1'b1;
  end else equalized_comb=rounded_comb[OUTPUT_W-1:0];

  if(equalized_comb<THRESHOLD_LOW) begin
    level_comb=-768;
    gray_comb=2'b00;
  end else if(equalized_comb<0) begin
    level_comb=-256;
    gray_comb=2'b01;
  end else if(equalized_comb<THRESHOLD_HIGH) begin
    level_comb=256;
    gray_comb=2'b11;
  end else begin
    level_comb=768;
    gray_comb=2'b10;
  end
  gray_difference=gray_comb^in_reference_gray;
  bit_errors_comb=gray_difference[0]+gray_difference[1];
  symbol_error_comb=gray_comb!=in_reference_gray;
end

integer state_index;
always @(posedge clk) begin
  if(!rst_n) begin
    out_valid<=1'b0;
    out_equalized<={OUTPUT_W{1'b0}};
    out_level<={SAMPLE_W{1'b0}};
    out_gray<=2'b00;
    out_symbol_error<=1'b0;
    out_bit_errors<=2'b00;
    out_accepted_count<={COUNT_W{1'b0}};
    out_symbol_error_count<={COUNT_W{1'b0}};
    out_bit_error_count<={COUNT_W{1'b0}};
    out_arithmetic_saturated<=1'b0;
    for(state_index=0;state_index<FFE_TAPS-1;state_index=state_index+1)
      sample_history[state_index]<={SAMPLE_W{1'b0}};
    for(state_index=0;state_index<DFE_TAPS;state_index=state_index+1)
      decision_history[state_index]<={SAMPLE_W{1'b0}};
  end else if(in_ready) begin
    out_valid<=in_valid;
    if(in_valid) begin
      out_equalized<=equalized_comb;
      out_level<=level_comb;
      out_gray<=gray_comb;
      out_symbol_error<=symbol_error_comb;
      out_bit_errors<=bit_errors_comb;
      out_accepted_count<=count_add(out_accepted_count,2'd1);
      out_symbol_error_count<=count_add(out_symbol_error_count,{1'b0,symbol_error_comb});
      out_bit_error_count<=count_add(out_bit_error_count,bit_errors_comb);
      out_arithmetic_saturated<=arithmetic_saturated_comb;
      for(state_index=FFE_TAPS-2;state_index>0;state_index=state_index-1)
        sample_history[state_index]<=sample_history[state_index-1];
      sample_history[0]<=in_sample;
      decision_history[1]<=decision_history[0];
      decision_history[0]<=level_comb;
    end else begin
      out_equalized<={OUTPUT_W{1'b0}};
      out_level<={SAMPLE_W{1'b0}};
      out_gray<=2'b00;
      out_symbol_error<=1'b0;
      out_bit_errors<=2'b00;
      out_arithmetic_saturated<=1'b0;
    end
  end
end
endmodule
`default_nettype wire
