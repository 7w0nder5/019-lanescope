`default_nettype none
module lanescope_pam4_equalizer_formal(
  input wire clk,
  input wire in_valid,
  input wire out_ready,
  input wire signed [15:0] in_sample,
  input wire [1:0] in_reference_gray,
  input wire [63:0] in_ffe_taps,
  input wire [31:0] in_dfe_taps,
  output wire mismatch
);
reg rst_n=1'b0;
wire in_ready,out_valid,out_symbol_error,out_arithmetic_saturated;
wire signed [17:0] out_equalized;
wire signed [15:0] out_level;
wire [1:0] out_gray,out_bit_errors;
wire [31:0] out_accepted_count,out_symbol_error_count,out_bit_error_count;
lanescope_pam4_equalizer dut(.*);

function automatic [31:0] add_count;
  input [31:0] value;
  input [1:0] increment;
  reg [32:0] expanded;
  begin
    expanded={1'b0,value}+increment;
    add_count=expanded[32] ? 32'hffffffff : expanded[31:0];
  end
endfunction

reg past=1'b0;
reg prev_rst_n=1'b0,prev_in_valid=1'b0,prev_in_ready=1'b0,prev_out_valid=1'b0;
reg signed [17:0] prev_equalized=0;
reg signed [15:0] prev_level=0;
reg [1:0] prev_gray=0,prev_bit_errors=0;
reg prev_symbol_error=0,prev_saturated=0;
reg [31:0] prev_accepted=0,prev_symbol_count=0,prev_bit_count=0;
always @(posedge clk) begin
  rst_n<=1'b1;
  past<=1'b1;
  prev_rst_n<=rst_n;
  prev_in_valid<=in_valid;
  prev_in_ready<=in_ready;
  prev_out_valid<=out_valid;
  prev_equalized<=out_equalized;
  prev_level<=out_level;
  prev_gray<=out_gray;
  prev_symbol_error<=out_symbol_error;
  prev_bit_errors<=out_bit_errors;
  prev_accepted<=out_accepted_count;
  prev_symbol_count<=out_symbol_error_count;
  prev_bit_count<=out_bit_error_count;
  prev_saturated<=out_arithmetic_saturated;
end

wire reset_bad=!prev_rst_n && (out_valid || out_equalized!=0 || out_level!=0 ||
  out_gray!=0 || out_symbol_error || out_bit_errors!=0 || out_accepted_count!=0 ||
  out_symbol_error_count!=0 || out_bit_error_count!=0 || out_arithmetic_saturated);
wire valid_bad=prev_rst_n && out_valid!=(prev_in_ready ? prev_in_valid : prev_out_valid);
wire stall_bad=prev_rst_n && !prev_in_ready && (
  out_equalized!=prev_equalized || out_level!=prev_level || out_gray!=prev_gray ||
  out_symbol_error!=prev_symbol_error || out_bit_errors!=prev_bit_errors ||
  out_accepted_count!=prev_accepted || out_symbol_error_count!=prev_symbol_count ||
  out_bit_error_count!=prev_bit_count || out_arithmetic_saturated!=prev_saturated);
wire accept_count_bad=prev_rst_n && prev_in_ready && prev_in_valid && (
  out_accepted_count!=add_count(prev_accepted,1) ||
  out_symbol_error_count!=add_count(prev_symbol_count,{1'b0,out_symbol_error}) ||
  out_bit_error_count!=add_count(prev_bit_count,out_bit_errors));
wire bubble_bad=prev_rst_n && prev_in_ready && !prev_in_valid && (
  out_equalized!=0 || out_level!=0 || out_gray!=0 || out_symbol_error ||
  out_bit_errors!=0 || out_arithmetic_saturated ||
  out_accepted_count!=prev_accepted || out_symbol_error_count!=prev_symbol_count ||
  out_bit_error_count!=prev_bit_count);
assign mismatch=(in_ready!=(!out_valid||out_ready)) ||
  (past && (reset_bad||valid_bad||stall_bad||accept_count_bad||bubble_bad));
endmodule
`default_nettype wire
