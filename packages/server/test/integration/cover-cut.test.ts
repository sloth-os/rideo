import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { coverFilter, parseLevelLog, soundFloor, soundIslands } from '@rideo/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cutCover, locateFrame, soundLevels } from '../../src/media/coverage';
import { ff } from '../helpers/media';

const run = promisify(execFile);

/**
 * The cut of a shot from its master take, through native ffmpeg (docs/design/coverage.md#the-cut): the right part of
 * the picture, the right seconds, and a move that is placed anew at every frame.
 */
let dir: string;
let master: string;
const [W, H, FPS] = [640, 360, 24];

/** The luma of every frame of a video, at the size given. */
async function grayFrames(video: string, w: number, h: number): Promise<Buffer[]> {
  const { stdout } = await run(
    process.env.RIDEO_FFMPEG_PATH ?? 'ffmpeg',
    ['-v', 'error', '-i', video, '-vf', `scale=${w}:${h},format=gray`, '-f', 'rawvideo', '-'],
    { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 },
  );
  const frames: Buffer[] = [];
  for (let i = 0; i + w * h <= stdout.length; i += w * h) frames.push(stdout.subarray(i, i + w * h));
  return frames;
}

const mean = (frame: Buffer, w: number, x0: number, x1: number) => {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < frame.length; i++) {
    const x = i % w;
    if (x >= x0 && x < x1) {
      sum += frame[i]!;
      n++;
    }
  }
  return sum / n;
};

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'rideo-cover-'));
  master = join(dir, 'master.mp4');
  // Left half black, right half white, a grey ramp at the seam so a sub-pixel move shows in every frame;
  // a faint hum for two seconds, then a tone
  await ff.run([
    '-f',
    'lavfi',
    '-i',
    `color=c=black:size=${W}x${H}:rate=${FPS}:duration=4`,
    '-f',
    'lavfi',
    '-i',
    "aevalsrc='if(gt(t\\,2)\\,0.3*sin(2*PI*330*t)\\,0.003*sin(2*PI*100*t))':d=4:s=48000",
    '-vf',
    `geq=lum='clip((X-${W / 2 - 40})*255/80\\,0\\,255)':cb=128:cr=128`,
    '-c:v',
    'libx264',
    '-crf',
    '10',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    master,
  ]);
}, 120_000);
afterAll(async () => rm(dir, { recursive: true, force: true }));

const base = { take: { width: W, height: H }, film: { width: W, height: H }, fps: FPS, sharpen: 0.7 };

describe('the cut of a shot from its master take', () => {
  it('shows the window at the film size for the seconds asked, with its sound', async () => {
    const out = join(dir, 'right.mp4');
    await cutCover(ff, {
      ...base,
      master,
      out,
      in: 1,
      outSec: 3,
      // the right half of the picture's width: white but for the end of the ramp at its left edge
      window: { from: { x: 0.5, y: 0.25, w: 0.5, h: 0.5 } },
      sound: true,
    });
    const probe = await ff.probe(out);
    expect(probe).toMatchObject({ width: W, height: H, hasAudio: true });
    expect(probe.durationSec).toBeCloseTo(2, 1);
    const frames = await grayFrames(out, 64, 36);
    expect(frames).toHaveLength(2 * FPS);
    expect(mean(frames[0]!, 64, 32, 64)).toBeGreaterThan(225);
    // the whole frame of the same seconds is half black
    const whole = join(dir, 'whole.mp4');
    await cutCover(ff, { ...base, master, out: whole, in: 1, outSec: 3, window: null, sound: false });
    const wide = await grayFrames(whole, 64, 36);
    expect(mean(wide[0]!, 64, 0, 24)).toBeLessThan(30);
    expect(mean(wide[0]!, 64, 40, 64)).toBeGreaterThan(225);
    expect((await ff.probe(whole)).hasAudio).toBe(false);
  }, 120_000);

  it('moves a window at sub-pixel positions: every frame of a slow pan differs from the one before', async () => {
    // 12 px of the take over 48 frames: a quarter of a pixel a frame. A window placed on whole pixels would show
    // the same picture three frames in four
    const out = join(dir, 'pan.mp4');
    const window = {
      from: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
      to: { x: 0.25 + 12 / W, y: 0.25, w: 0.5, h: 0.5 },
      ease: 'linear' as const,
    };
    await cutCover(ff, { ...base, master, out, in: 0, outSec: 2, window, sound: false });
    // The cut itself (x264 at COVER_MOVE_CRF): no frame of the pan is held
    const cut = (await grayFrames(out, W, H)).map((f) => mean(f, W, W / 2 - 60, W / 2 + 60));
    expect(cut).toHaveLength(2 * FPS);
    for (const [i, v] of cut.slice(1).entries()) expect(v - cut[i]!).toBeGreaterThan(0.2);
    // The placement is the filter's: measured before the encoder too
    const lossless = join(dir, 'pan.mkv');
    await ff.run([
      '-i',
      master,
      '-t',
      '2',
      '-vf',
      coverFilter({ ...base, window, durationSec: 2 }),
      '-an',
      '-c:v',
      'ffv1',
      lossless,
    ]);
    const frames = await grayFrames(lossless, W, H);
    expect(frames).toHaveLength(2 * FPS);
    // The seam's ramp slides left as the window pans right: the middle band brightens a little every frame
    const band = frames.map((f) => mean(f, W, W / 2 - 60, W / 2 + 60));
    const steps = band.slice(1).map((v, i) => v - band[i]!);
    const moving = steps.filter((d) => d > 0.05).length;
    expect(moving).toBeGreaterThanOrEqual(44);
    const average = (band.at(-1)! - band[0]!) / (frames.length - 1);
    expect(average).toBeGreaterThan(0.5);
    // and by about the same amount each time: a window placed on whole pixels holds for three frames (a step of
    // nothing) and then jumps (four times the mean)
    for (const d of steps) {
      expect(d).toBeGreaterThan(average * 0.1);
      expect(d).toBeLessThan(average * 2.2);
    }
  }, 120_000);
});

describe('what is read from a take without a model', () => {
  it('finds where the take is loud and the level between', async () => {
    const levels = await soundLevels(ff, master);
    expect(levels.length).toBeGreaterThan(70);
    const islands = soundIslands(levels);
    expect(islands).toHaveLength(1);
    expect(islands[0]![0]).toBeCloseTo(2, 1);
    expect(islands[0]![1]).toBeCloseTo(4, 1);
    // the hum before the tone: 0.003 of full scale
    expect(soundFloor(levels, islands)).toBeCloseTo(-53.5, 0);
    expect(parseLevelLog('frame:3 pts:7200 pts_time:0.15\nlavfi.astats.Overall.RMS_level=-inf')).toEqual([
      [0.15, -99],
    ]);
  }, 60_000);

  it('pads a frame to the square picture the locating model reads', async () => {
    const png = await locateFrame(ff, master, 1, join(dir, 'locate.png'));
    // PNG: width and height at bytes 16–23
    expect(png.readUInt32BE(16)).toBe(1000);
    expect(png.readUInt32BE(20)).toBe(1000);
  }, 60_000);
});
