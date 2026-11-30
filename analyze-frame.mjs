import fs from 'fs';
import zlib from 'zlib';

const buffer = fs.readFileSync('public/frames/custom/1.png');

let offset = 8;
const idatChunks = [];
while (offset < buffer.length) {
  const length = buffer.readUInt32BE(offset);
  const type = buffer.toString('ascii', offset + 4, offset + 8);
  const data = buffer.slice(offset + 8, offset + 8 + length);
  if (type === 'IDAT') idatChunks.push(data);
  offset += 12 + length;
  if (type === 'IEND') break;
}

const compressedData = Buffer.concat(idatChunks);
const decompressed = zlib.inflateSync(compressedData);

const width = 408;
const height = 612;
const bytesPerPixel = 4;
const stride = width * bytesPerPixel + 1;

// Find horizontal white bands (potential photo rows)
console.log('Scanning for horizontal white bands...');
const whiteRows = [];
for (let y = 0; y < height; y++) {
  const scanlineOffset = y * stride + 1;
  let whiteCount = 0;
  for (let x = 0; x < width; x++) {
    const pixelOffset = scanlineOffset + x * bytesPerPixel;
    const r = decompressed[pixelOffset];
    const g = decompressed[pixelOffset + 1];
    const b = decompressed[pixelOffset + 2];
    if (r > 240 && g > 240 && b > 240) whiteCount++;
  }
  if (whiteCount > 20) {
    whiteRows.push({y, whiteCount});
  }
}

console.log('Rows with significant white pixels:');
whiteRows.forEach(r => console.log('  y=', r.y, 'whiteCount=', r.whiteCount));

// Group contiguous white rows into bands
const bands = [];
let currentBand = null;
for (const row of whiteRows) {
  if (!currentBand || row.y > currentBand.endY + 2) {
    if (currentBand) bands.push(currentBand);
    currentBand = {startY: row.y, endY: row.y};
  } else {
    currentBand.endY = row.y;
  }
}
if (currentBand) bands.push(currentBand);

console.log('\nWhite bands (potential photo rows):');
bands.forEach((b, i) => {
  console.log('  Band', i, ': y=', b.startY, '-', b.endY, 'height=', b.endY - b.startY + 1);
});

// For each band, find horizontal white regions (individual photo openings)
bands.forEach((band, bandIdx) => {
  const whiteCols = new Map();
  for (let y = band.startY; y <= band.endY; y++) {
    const scanlineOffset = y * stride + 1;
    for (let x = 0; x < width; x++) {
      const pixelOffset = scanlineOffset + x * bytesPerPixel;
      const r = decompressed[pixelOffset];
      const g = decompressed[pixelOffset + 1];
      const b = decompressed[pixelOffset + 2];
      if (r > 240 && g > 240 && b > 240) {
        whiteCols.set(x, (whiteCols.get(x) || 0) + 1);
      }
    }
  }
  
  const sortedCols = Array.from(whiteCols.keys()).sort((a,b) => a-b);
  const groups = [];
  let groupStart = sortedCols[0];
  let prev = sortedCols[0];
  for (let i = 1; i < sortedCols.length; i++) {
    if (sortedCols[i] > prev + 5) {
      groups.push({start: groupStart, end: prev, width: prev - groupStart + 1});
      groupStart = sortedCols[i];
    }
    prev = sortedCols[i];
  }
  groups.push({start: groupStart, end: prev, width: prev - groupStart + 1});
  
  console.log('  Band', bandIdx, 'photo openings:');
  groups.filter(g => g.width > 10).forEach((g, i) => {
    console.log('    Opening', i, ': x=', g.start, '-', g.end, 'width=', g.width, 'center=', Math.round((g.start+g.end)/2));
  });
});