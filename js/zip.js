(function (NS) {
  'use strict';
  const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let i = 0; i < 8; i++) n = ((n >>> 1) ^ ((n & 1) ? 0xEDB88320 : 0)) >>> 0;
    return n;
  });

  function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++)
      crc = CRC_TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function createZip(entries) {
    const encoder = new TextEncoder(), now = new Date();
    const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    let length = 22;
    const files = entries.map(({name, data}) => {
      const path = encoder.encode(name);
      if (path.length > 65535) throw Error('文件名过长');
      length += 76 + 2 * path.length + data.length;
      return { path, data, crc: crc32(data) };
    });
    if (length >= 0xffffffff || files.length >= 65535)
      throw Error('超出标准 ZIP 容量，请降低截图分辨率或分批导出');
    const bytes = new Uint8Array(length), view = new DataView(bytes.buffer);
    let p = 0;
    function u16(n) { view.setUint16(p, n, true); p += 2; }
    function u32(n) { view.setUint32(p, n, true); p += 4; }
    function put(arr) { bytes.set(arr, p); p += arr.length; }
    function header(f) {
      u16(20); u16(0x0800); u16(0); u16(time); u16(date);
      u32(f.crc); u32(f.data.length); u32(f.data.length);
      u16(f.path.length); u16(0);
    }
    for (const f of files) {
      f.offset = p;
      u32(0x04034b50); header(f); put(f.path); put(f.data);
    }
    const start = p;
    for (const f of files) {
      u32(0x02014b50); u16(20); header(f);
      u16(0); u16(0); u16(0); u32(0); u32(f.offset); put(f.path);
    }
    const size = p - start;
    u32(0x06054b50); u16(0); u16(0); u16(files.length); u16(files.length);
    u32(size); u32(start); u16(0);
    return bytes;
  }

  function download(filename, blob) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }

  function downloadZip(filename, uint8Array) {
    download(filename, new Blob([uint8Array], { type: 'application/zip' }));
  }
  NS.Zip = { crc32, createZip, download, downloadZip };
})(window.FrameDeskNS = window.FrameDeskNS || {});
