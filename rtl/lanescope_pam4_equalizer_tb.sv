`default_nettype none
module lanescope_pam4_equalizer_tb;
parameter integer COUNT=32768;
reg clk=1'b0;
always #5 clk=~clk;
reg rst_n=1'b0;
reg in_valid=1'b0;
wire in_ready;
reg signed [15:0] in_sample=0;
reg [1:0] in_reference_gray=0;
reg [63:0] in_ffe_taps=0;
reg [31:0] in_dfe_taps=0;
wire out_valid;
reg out_ready=1'b0;
wire signed [17:0] out_equalized;
wire signed [15:0] out_level;
wire [1:0] out_gray;
wire out_symbol_error;
wire [1:0] out_bit_errors;
wire [31:0] out_accepted_count;
wire [31:0] out_symbol_error_count;
wire [31:0] out_bit_error_count;
wire out_arithmetic_saturated;

lanescope_pam4_equalizer dut(.*);

reg [116:0] vectors [0:COUNT-1];
reg [116:0] vector_word;
reg pre_ready;
reg [1023:0] vector_file;
integer index;
initial begin
  if(!$value$plusargs("VECTORS=%s",vector_file)) begin
    $display("missing +VECTORS");
    $finish_and_return(2);
  end
  $readmemh(vector_file,vectors);
  for(index=0;index<COUNT;index=index+1) begin
    @(negedge clk);
    vector_word=vectors[index];
    rst_n=vector_word[0];
    in_valid=vector_word[1];
    out_ready=vector_word[2];
    in_sample=vector_word[18:3];
    in_reference_gray=vector_word[20:19];
    in_ffe_taps=vector_word[84:21];
    in_dfe_taps=vector_word[116:85];
    #1 pre_ready=in_ready;
    @(posedge clk);
    #1 $display("%035x",{out_arithmetic_saturated,out_bit_error_count,
      out_symbol_error_count,out_accepted_count,out_bit_errors,out_symbol_error,
      out_gray,out_level,{{2{out_equalized[17]}},out_equalized},out_valid,pre_ready});
  end
  $finish;
end
endmodule
`default_nettype wire
