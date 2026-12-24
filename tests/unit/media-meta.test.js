// Media Sorter: metadata readers (JPEG EXIF, EXIF inside other formats, MP4 creation time, dates in file names, fingerprints).
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../../02-media-sorter/meta.js');

/** A little-endian TIFF block: camera model "Pixel 8" in IFD0, DateTimeOriginal in the Exif IFD. */
function tiff(date = '2023:05:14 10:20:30') {
  const b = Buffer.alloc(84);
  b.write('II', 0, 'latin1'); b.writeUInt16LE(42, 2); b.writeUInt32LE(8, 4);
  b.writeUInt16LE(2, 8);
  b.writeUInt16LE(0x0110, 10); b.writeUInt16LE(2, 12); b.writeUInt32LE(8, 14); b.writeUInt32LE(38, 18);  // Model -> 38
  b.writeUInt16LE(0x8769, 22); b.writeUInt16LE(4, 24); b.writeUInt32LE(1, 26); b.writeUInt32LE(46, 30);  // Exif IFD -> 46
  b.writeUInt32LE(0, 34);
  b.write('Pixel 8\0', 38, 'latin1');
  b.writeUInt16LE(1, 46);
  b.writeUInt16LE(0x9003, 48); b.writeUInt16LE(2, 50); b.writeUInt32LE(20, 52); b.writeUInt32LE(64, 56);  // DateTimeOriginal -> 64
  b.writeUInt32LE(0, 60);
  b.write(date + '\0', 64, 'latin1');
  return b;
}
function jpeg(t) {
  const app1 = Buffer.alloc(4); app1.writeUInt16BE(0xFFE1, 0); app1.writeUInt16BE(2 + 6 + t.length, 2);
  return new Blob([Buffer.from([0xFF, 0xD8]), app1, Buffer.from('Exif\0\0', 'latin1'), t, Buffer.from([0xFF, 0xD9])]);
}

test('JPEG EXIF: date taken and camera model', async () => {
  const ex = await M.jpegExif(jpeg(tiff()));
  assert.equal(ex.model, 'Pixel 8');
  assert.equal(ex.date.getTime(), new Date(2023, 4, 14, 10, 20, 30).getTime());
  assert.equal(await M.jpegExif(new Blob([Buffer.from('not a jpeg')])), null);
  assert.equal((await M.jpegExif(jpeg(tiff('0000:00:00 00:00:00')))).date, null); // cameras with no clock set
});

test('EXIF inside other formats (HEIC / PNG / WebP keep an Exif block too)', async () => {
  const fake = new Blob([Buffer.from('....ftypheic....junk', 'latin1'), Buffer.from('Exif\0\0', 'latin1'), tiff('2021:01:02 03:04:05')]);
  const ex = await M.anyExif(fake);
  assert.equal(ex.date.getTime(), new Date(2021, 0, 2, 3, 4, 5).getTime());
  assert.equal(await M.anyExif(new Blob([Buffer.alloc(200)])), null);
});

test('MP4 / MOV creation time from the mvhd atom', async () => {
  const secs = (Date.UTC(2022, 11, 31, 23, 59, 59) - Date.UTC(1904, 0, 1)) / 1000;
  const mvhd = Buffer.alloc(32); mvhd.writeUInt32BE(32, 0); mvhd.write('mvhd', 4, 'latin1'); mvhd.writeUInt32BE(0, 8); mvhd.writeUInt32BE(secs, 12);
  const file = new Blob([Buffer.from('\0\0\0\x14ftypisom\0\0\0\0isom\0\0\0\x28moov', 'latin1'), mvhd, Buffer.alloc(64)]);
  assert.equal((await M.mp4Date(file)).toISOString(), '2022-12-31T23:59:59.000Z');
  const blank = Buffer.from(mvhd); blank.writeUInt32BE(0, 12); // no date written
  assert.equal(await M.mp4Date(new Blob([blank, Buffer.alloc(64)])), null);
});

test('dates in file names: phones, WhatsApp, screenshots, no seconds, impossible dates', () => {
  const at = (...a) => new Date(...a).getTime();
  assert.equal(M.nameDate('IMG_20240512_093015.jpg').getTime(), at(2024, 4, 12, 9, 30, 15));
  assert.equal(M.nameDate('PXL_20240703_101200123.jpg').getTime(), at(2024, 6, 3, 10, 12, 0));
  assert.equal(M.nameDate('IMG-20231103-WA0007.jpg').getTime(), at(2023, 10, 3, 12, 0, 0));      // no time: noon
  assert.equal(M.nameDate('Screenshot_2024-09-02-10-11-12.png').getTime(), at(2024, 8, 2, 10, 11, 12));
  assert.equal(M.nameDate('photo_2024-05-12_09-30.jpg').getTime(), at(2024, 4, 12, 9, 30, 0));
  assert.equal(M.nameDate('scan 20230231.jpg'), null);                                            // 31 February
  assert.equal(M.nameDate('holiday copy.jpg'), null);
  assert.equal(M.nameDate('1700000000000.jpg').getTime(), 1700000000000);                         // unix millis
});

test('fingerprint: same bytes, same print; different bytes, different print', async () => {
  const a = await M.fingerprint(new Blob([Buffer.from('same photo bytes')]));
  assert.equal(a, await M.fingerprint(new Blob([Buffer.from('same photo bytes')])));
  assert.notEqual(a, await M.fingerprint(new Blob([Buffer.from('other photo bytes')])));
  assert.equal(M.hamming('ff00', 'ff01'), 1);
});
