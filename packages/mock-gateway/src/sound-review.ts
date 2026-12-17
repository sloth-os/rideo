import type { SoundReviewInput } from '@rideo/shared';

/**
 * The mock audio-visual model's review of a designed sound (docs/design/sound-design.md#mock-gateway): a master at
 * −9 dB or lower, or a filter open above 12 kHz against an intent that is muffled, distant or behind something, scores
 * 6 with edits that fix it (the master to −3 dB, that filter to 2 kHz); anything else scores 8.5 with no edits.
 */
export function soundReview(input: SoundReviewInput) {
  const master = input.sound.master.gainDb ?? 0;
  const muffled = /muffled|distant|behind|through a wall|far away|next room/i.test(input.sound.intent);
  const top = (v: unknown) =>
    typeof v === 'number'
      ? v
      : v && typeof v === 'object' && 'curve' in v
        ? (v as { curve: [number, number] }).curve[1]
        : 0;
  const open = input.sound.layers.find((l) => top(l.values.cutoff) > 12000);
  const quiet = master <= -9;
  const edits: { layer: string; param: string; value: number; reason: string }[] = [];
  const issues: { at: number | null; title: string; detail: string }[] = [];
  if (quiet) {
    edits.push({
      layer: 'master',
      param: 'gainDb',
      value: -3,
      reason: 'the sound is buried under the scene',
    });
    issues.push({ at: input.placement?.videoAt ?? 0, title: 'Too quiet', detail: 'barely heard in the mix' });
  }
  if (muffled && open) {
    edits.push({
      layer: open.id,
      param: 'cutoff',
      value: 2000,
      reason: 'it should sound muffled, not bright',
    });
    issues.push({
      at: input.placement?.videoAt ?? 0,
      title: 'Too bright',
      detail: 'the intent asks for a muffled sound',
    });
  }
  if (edits.length)
    return {
      scores: { fit: 6, sync: 7, realism: 6, mix: 5 },
      summary: `${input.sound.name} needs work: ${issues.map((i) => i.title.toLowerCase()).join(', ')}.`,
      issues,
      edits,
    };
  return {
    scores: { fit: 8.5, sync: 8.5, realism: 8.5, mix: 8.5 },
    summary: `${input.sound.name} fits ${input.placement ? 'its shot' : 'its intent'}.`,
    issues: [],
    edits: [],
  };
}
