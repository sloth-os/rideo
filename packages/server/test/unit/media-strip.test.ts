import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Ffmpeg } from '../../src/media/ffmpeg';
import { clipStrip } from '../../src/media/frames';

/*
 * A previz clip's strip for its review (docs/design/previz.md#the-review): its first, middle and last frames side by
 * side, its shot's label drawn on a band above them.
 */

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0)) await c();
});

async function tmp() {
  const dir = await mkdtemp(join(tmpdir(), 'rideo-strip-'));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

/** An ffmpeg that writes its output (the last argument), failing a run whose graph draws text when `noFont`. */
function fakeFfmpeg(o: { noFont?: boolean } = {}) {
  const runs: string[][] = [];
  return {
    runs,
    ff: {
      run: async (args: string[]) => {
        runs.push(args);
        if (o.noFont && args.some((a) => a.includes('drawtext'))) throw new Error('Cannot find a valid font');
        await writeFile(args.at(-1)!, 'frame');
        return '';
      },
    } as unknown as Ffmpeg,
  };
}

const graphOf = (args: string[]) => args[args.indexOf('-filter_complex') + 1]!;

describe('a previz clip strip for its review', () => {
  // the hiking film's round 60, scene 1: three shots from one station, S5's walk read into S2's hop on one mark
  it("draws its shot's label on a band above its frames", async () => {
    const dir = await tmp();
    const { ff, runs } = fakeFfmpeg();
    const out = await clipStrip(ff, join(dir, 'clip.mp4'), 3, dir, 'strip', 384, undefined, 'C1·S2');
    expect(existsSync(out)).toBe(true);
    const graph = graphOf(runs.at(-1)!);
    expect(graph).toContain('hstack=inputs=3');
    expect(graph).toMatch(/pad=iw:ih\+28:0:28:color=white,drawtext=text='C1·S2':/);
    // no label: the frames alone, as before
    const plain = fakeFfmpeg();
    await clipStrip(plain.ff, join(dir, 'clip.mp4'), 3, dir, 'plain', 384);
    expect(graphOf(plain.runs.at(-1)!)).not.toContain('drawtext');
  });

  it('goes unlabelled where no font draws the label, and draws only what a label may show', async () => {
    const dir = await tmp();
    const { ff, runs } = fakeFfmpeg({ noFont: true });
    const out = await clipStrip(ff, join(dir, 'clip.mp4'), 3, dir, 'strip', 384, undefined, 'C1·S2');
    expect(existsSync(out)).toBe(true);
    expect(graphOf(runs.at(-2)!)).toContain('drawtext');
    expect(graphOf(runs.at(-1)!)).not.toContain('drawtext');
    const odd = fakeFfmpeg();
    await clipStrip(odd.ff, join(dir, 'clip.mp4'), 3, dir, 'odd', 384, undefined, "C1·S2':x=0;[x]");
    expect(graphOf(odd.runs.at(-1)!)).toMatch(/drawtext=text='C1·S2x0x':/);
  });

  it('keeps an abort while it draws the label', async () => {
    const dir = await tmp();
    const ac = new AbortController();
    const ff = {
      run: async (args: string[]) => {
        if (args.some((a) => a.includes('drawtext'))) {
          ac.abort();
          throw new Error('aborted');
        }
        await writeFile(args.at(-1)!, 'frame');
        return '';
      },
    } as unknown as Ffmpeg;
    await expect(
      clipStrip(ff, join(dir, 'clip.mp4'), 3, dir, 'strip', 384, ac.signal, 'C1·S2'),
    ).rejects.toThrow('aborted');
  });

  const ffmpeg = (() => {
    try {
      execFileSync('ffmpeg', ['-hide_banner', '-version'], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  })();
  it.skipIf(!ffmpeg)('makes a strip a band taller than its frames with a real ffmpeg', async () => {
    const dir = await tmp();
    const clip = join(dir, 'clip.mp4');
    execFileSync('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc=size=320x180:rate=24:duration=2',
      '-pix_fmt',
      'yuv420p',
      clip,
    ]);
    const ff = new Ffmpeg({ ffmpegPath: 'ffmpeg', ffprobePath: 'ffprobe' });
    const height = (file: string) =>
      Number(
        execFileSync('ffprobe', [
          '-v',
          'error',
          '-select_streams',
          'v:0',
          '-show_entries',
          'stream=height',
          '-of',
          'csv=p=0',
          file,
        ])
          .toString()
          .trim(),
      );
    const labelled = await clipStrip(ff, clip, 2, dir, 'labelled', 320, undefined, 'C1·S2');
    const plain = await clipStrip(ff, clip, 2, dir, 'plain', 320);
    expect(height(plain)).toBe(180);
    expect(height(labelled)).toBe(208);
  });
});
