// Transaction scoreboard for the folded datapath. Delays are counted in
// advancing edges. The software result is sampled at input acceptance.
`timescale 1ns/1ps
module stream_tb;
  reg clk=0, rst_n=0, offer=0, take=1;
  always #5 clk=~clk;
  reg [15:0] sample;
  reg [1:0] reference_gray;
  reg [63:0] ffe;
  reg [31:0] dfe;
  reg [22:0] expected;
  wire ready, valid, saturated;
  wire [17:0] equalized;
  wire [1:0] gray, errors;
  wire [22:0] result={saturated,errors,gray,equalized};
  folded_equalizer dut(
    .clk(clk),.rst_n(rst_n),.in_valid(offer),.in_ready(ready),
    .in_sample(sample),.in_reference_gray(reference_gray),
    .in_ffe_taps(ffe),.in_dfe_taps(dfe),
    .out_valid(valid),.out_ready(take),.out_equalized(equalized),
    .out_gray(gray),.out_bit_errors(errors),.out_arithmetic_saturated(saturated));

  integer tick=0, sent=0, got=0, count=0, holds=0, flushed=0, resets=0;
  integer due[0:1];
  reg [22:0] queue[0:1];
  integer head=0, tail=0;
  integer burst=0, last=-6;
  reg [31:0] rng=32'hba1d0427;
  reg stress;
  always @(posedge clk) begin
    if (!rst_n) begin
      if (valid !== 0 || ready !== 0) $fatal(1,"transfer in reset");
      flushed=flushed+count;
      resets=resets+1;
      head=0; tail=0; count=0; burst=0;
    end else begin
      if (valid !== (count>0 && due[head]==tick)) $fatal(1,"unexpected valid at %d",tick);
      if (valid && result !== queue[head])
        $fatal(1,"output %d expected %h got %h",got,queue[head],result);
      if (valid && !take) begin
        if (ready !== 0) $fatal(1,"ready during blocked retirement");
        holds=holds+1;
      end else begin
        if (valid) begin
          head=1-head; count=count-1; got=got+1;
        end
        if (offer && ready) begin
          if (count>=2) $fatal(1,"more than two in flight");
          if (burst>0 && (tick-last<6 || (!stress && tick-last!=6)))
            $fatal(1,"unexpected initiation interval");
          queue[tail]=expected;
          due[tail]=tick+9;
          tail=1-tail; count=count+1; sent=sent+1;
          burst=burst+1; last=tick;
        end
        tick=tick+1;
      end
    end
    rng <= {rng[30:0],rng[31]^rng[21]^rng[1]^rng[0]};
  end

  // Drive only on falling edges. Hold an offered transaction until accepted.
  task idle;
    begin
      offer=0;
      sample='x; reference_gray='x; ffe='x; dfe='x;
      take=1;
    end
  endtask
  task restart;
    begin
      idle();
      rst_n=0; @(negedge clk); rst_n=1;
    end
  endtask
  integer fd, fields, first, offset, gap, before_vectors;
  reg [15:0] s;
  reg [1:0] g;
  reg [63:0] a;
  reg [31:0] b;
  reg [22:0] y;
  initial begin
    stress=$test$plusargs("stress");
    fd=$fopen("vectors.hex","r");
    if (!fd) $fatal(1,"missing vectors");
    @(negedge clk);
    // Abort in each phase, including a blocked output and two live symbols.
    for (offset=1;offset<=12;offset=offset+1) begin
      restart();
      offer=1; sample=0; ffe=0; dfe=0; reference_gray=3;
      expected={1'b0,2'b00,2'b11,18'd0}; take=0;
      repeat (offset) @(negedge clk);
    end
    restart();
    before_vectors=sent;
    fields=$fscanf(fd,"%d %h %h %h %h %h",first,s,g,a,b,y);
    while (fields==6) begin
      if (first) begin
        idle();
        while (count>0) @(negedge clk);
        restart();
      end
      if (stress && rng[3:0]==0) begin
        idle(); gap=7+rng[8:4]; repeat(gap) @(negedge clk);
      end
      sample=s; reference_gray=g; ffe=a; dfe=b; expected=y; offer=1;
      take=!stress || rng[0];
      #1; // let ready settle after reset release
      while (!ready) begin
        @(negedge clk);
        take=!stress || rng[0];
      end
      @(negedge clk);
      fields=$fscanf(fd,"%d %h %h %h %h %h",first,s,g,a,b,y);
    end
    if (!$feof(fd) || fields>0) $fatal(1,"malformed vectors");
    idle();
    repeat (18) @(negedge clk);
    if (count!=0 || got+flushed!=sent || got!=sent-before_vectors || got==0)
      $fatal(1,"dropped or duplicated transaction");
    if (stress && holds==0) $fatal(1,"no output backpressure");
    $display("checked=%0d stalls=%0d discarded=%0d",got,holds,flushed);
    $finish;
  end
  initial #60000000 $fatal(1,"timeout");
endmodule
