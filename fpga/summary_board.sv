// Alternative top for the fixed 1024 training + 1024 payload replay.
// Summarize scored records as they retire. Transmit during the next training
// window, while all fields below are still stable. No result capture RAM.
`default_nettype none
module summary_board #(
  parameter TRACKED = 0,
  parameter [15:0] FIRST_SEQ = 0
)(input wire CLK, output wire TX);
  reg run = 0;
  wire valid;
  wire [31:0] result;
  experiment dut(.clk(CLK), .run(run), .valid(valid), .result(result));

  reg [9:0] index = 0;
  reg [10:0] symbol_errors, saturations;
  reg [11:0] bit_errors; // up to two errors on each of 1024 symbols
  reg [15:0] first_index;
  reg [31:0] first_result;
  wire [1:0] errors = result[21:20];
  wire fault = |result[22:20];
  wire last = valid && &index;
  always @(posedge CLK) begin
    // One synchronous reset edge separates successive ROM replays.
    run <= !last;
    if (valid) begin
      index <= index + 1'b1;
      symbol_errors <= (index == 0 ? 11'd0 : symbol_errors) + (|errors);
      bit_errors <= (index == 0 ? 12'd0 : bit_errors) + errors;
      saturations <= (index == 0 ? 11'd0 : saturations) + result[22];
      if (index == 0 || (fault && &first_index)) begin
        first_index <= fault ? {6'd0,index} : 16'hffff;
        first_result <= fault ? result : 32'd0;
      end
    end
  end

  // CRC-32/ISO-HDLC over the exact 4096 payload bytes of LS19v001.
  // Four successive bytes fit between results six clocks apart. The input
  // words are big-endian, but bits of each byte enter the CRC LSB first.
  function automatic [31:0] step_crc(input [31:0] state, input [7:0] data);
    integer j;
    reg [31:0] v;
    begin
      v = state ^ {24'd0,data};
      for (j=0;j<8;j=j+1)
        v = (v >> 1) ^ (v[0] ? 32'hedb88320 : 32'd0);
      step_crc = v;
    end
  endfunction
  reg [31:0] crc, word;
  reg [2:0] left = 0;
  wire finish = left == 1 && index == 0;
  always @(posedge CLK) begin
    if (valid) begin
      if (index == 0) crc <= 32'hffffffff;
      word <= result;
      left <= 4;
    end else if (left != 0) begin
      crc <= step_crc(crc,word[31:24]);
      word <= word << 8;
      left <= left - 1'b1;
    end
  end

  // 24 * 10 * 12 = 2880 clocks on the wire. The next scored result is
  // more than 6144 clocks away. Serialize the stable counters in place.
  wire [127:0] body = {5'd0,symbol_errors,4'd0,bit_errors,
                       5'd0,saturations,first_index,first_result,~crc};
  reg [15:0] serial = FIRST_SEQ;
  reg [15:0] check;
  wire [191:0] packet = TRACKED ? {"LS2!",serial,body,check} : {"LS19s001",body};
  reg [4:0] cursor;
  reg [3:0] tick, bit_index;
  reg sending = 0;
  reg tx_reg = 1;
  assign TX = tx_reg;
  wire [7:0] octet = packet[cursor*8 +: 8];
  // Fold the current byte MSB-first into CRC-16/IBM-3740 during the
  // first eight clocks of its start bit. The UART itself is LSB-first.
  // Bytes 22 and 23 transmit the frozen check, so exclude both.
  always @(posedge CLK) begin
    if (finish) check <= 16'hffff;
    else if (sending && cursor >= 2 && bit_index == 0 && tick < 8)
      check <= (check << 1) ^ ((check[15] ^ octet[~tick[2:0]]) ? 16'h1021 : 16'd0);
    if (sending && cursor == 0 && bit_index == 9 && tick == 11)
      serial <= serial + 1'b1;
  end
  always @(posedge CLK) begin
    if (finish) begin
      sending <= 1;
      cursor <= 23;
      bit_index <= 0;
      tick <= 0;
    end else if (sending) begin
      case (bit_index)
        0: tx_reg <= 0;
        9: tx_reg <= 1;
        default: tx_reg <= octet[bit_index-1'b1];
      endcase
      tick <= tick == 11 ? 0 : tick + 1'b1;
      if (tick == 11) begin
        bit_index <= bit_index == 9 ? 0 : bit_index + 1'b1;
        if (bit_index == 9) begin
          if (cursor == 0) sending <= 0;
          else cursor <= cursor - 1'b1;
        end
      end
    end
  end

`ifdef CHECK_PARALLEL
  always @(posedge CLK)
    if (valid && (left != 0 || sending))
      $fatal(1,"payload overlaps CRC or UART service");
`endif
endmodule

module tracked_board #(parameter [15:0] FIRST_SEQ = 0)(input wire CLK, output wire TX);
  summary_board #(.TRACKED(1),.FIRST_SEQ(FIRST_SEQ)) channel(.CLK(CLK),.TX(TX));
endmodule
`default_nettype wire
