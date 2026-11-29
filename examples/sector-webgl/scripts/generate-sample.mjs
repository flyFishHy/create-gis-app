import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import process from 'node:process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { URL } from 'node:url';
import { geoJson } from './dataset.mjs';

const directory = new URL('../public/generated/', import.meta.url);
const file = new URL('cells-200000.geojson', directory);
const existing = await stat(file).catch((error) => {
  if (error.code !== 'ENOENT') throw error;
});

if (!existing?.size) {
  await mkdir(directory, { recursive: true });
  const temporary = new URL(`cells-200000.${process.pid}.tmp`, directory);
  try {
    await pipeline(Readable.from(geoJson(200_000, 'dense', 1729)), createWriteStream(temporary));
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
  process.stdout.write('Generated public/generated/cells-200000.geojson (200,000 records).\n');
}
