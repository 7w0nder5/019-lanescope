// Observe only the clock and TX. Decode two frames, check every sample
// in each bit cell and measure the interval between their first start bits.
`timescale 1ns/1ps
module summary_tb;
  reg clk = 0;
  wire tx;
`ifdef FULL_TRACE
  board dut(.CLK(clk),.TX(tx));
  localparam integer BYTES = 4104;
`else
  summary_board dut(.CLK(clk),.TX(tx));
  localparam integer BYTES = 24;
`endif
  always #41.667 clk = ~clk;
  integer ticks = 0;
  always @(posedge clk) begin
    ticks = ticks + 1;
    if (ticks > 1100000) $fatal(1,"UART timeout");
  end
  integer fd, frame, i, bit_no, j, start_tick, period;
  reg [9:0] bits;
  initial begin
    fd = $fopen("observed.bin","wb");
    if (!fd) $fatal(1,"cannot open capture");
    @(negedge clk);
    for (frame=0;frame<2;frame=frame+1) begin
      for (i=0;i<BYTES;i=i+1) begin
`ifndef FULL_TRACE
        if (i!=0 && tx!==0) $fatal(1,"unexpected interbyte gap");
`endif
        while (tx===1) @(negedge clk);
        if (i==0) begin
          if (frame==0) start_tick=ticks;
          else period=ticks-start_tick;
        end
        for (bit_no=0;bit_no<10;bit_no=bit_no+1) begin
          bits[bit_no]=tx;
          for (j=0;j<12;j=j+1) begin
            if (tx!==bits[bit_no]) $fatal(1,"unstable UART bit");
            @(negedge clk);
          end
        end
        if (bits[0]!==0 || bits[9]!==1 || ^bits===1'bx)
          $fatal(1,"invalid framing or unknown bit");
        $fwrite(fd,"%c",bits[8:1]);
      end
    end
    $fclose(fd);
    $display("period=%0d",period);
    $finish;
  end
endmodule
