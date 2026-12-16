/**
 * Tests: parts, sections and lyric line breaks survive the trip between full object and
 * template. All three templates are always reported, however the score was arrived at, and
 * both directions are checked:
 *
 * - object -> template: hand the derived objects back in and the template reported is the
 *   one the score derived for itself
 * - template -> object: hand the derived template back in and the objects rebuild identically
 *
 * Each is also rebuilt from the measure+beat form of its own template, since the two forms
 * have to name the same places -- a beat runs on through a measure written in more than one
 * sub-measure, which the split measures in HGW and IIW exercise.
 *
 * Covers three shapes: SATB on two staves (HGW), melody over accompaniment with a pre-built
 * parts and sections set (IIW), and melody with chords (TLL).
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import './setup.js';
import { initChScore, setupStandardHooks, buildFixedMock } from './helpers.js';
import {
  sampleMusicXmlHGW, sampleMusicXmlIIW, sampleMusicXmlTLL, sampleMusicXmlTwoPart,
} from './song-data.js';

let ChScore, origDrawScore;

beforeAll(async () => {
  ({ ChScore, origDrawScore } = await initChScore());
});

setupStandardHooks();

// What identifies a section or a part, and where it applies. Compared as a whole so a
// difference anywhere in the shape fails rather than only the fields a test remembered.
const shapeSections = (sections) => (sections ?? []).map(section => ({
  sectionId: section.sectionId,
  type: section.type,
  marker: section.marker,
  placement: section.placement,
  ranges: (section.chordPositionRanges ?? []).map(range => [
    range.start, range.end,
    (range.staffNumbers ?? []).join(','),
    (range.lyricLineIds ?? []).join(','),
  ]),
}));

const shapeParts = (parts) => (parts ?? []).map(part => ({
  partId: part.partId,
  isVocal: part.isVocal,
  placement: part.placement,
  refs: Object.entries(part.chordPositionRefs ?? {}).map(([chordPosition, ref]) => [
    chordPosition, ref.isMelody, (ref.staffNumbers ?? []).join(','),
  ]),
}));

const load = async (scoreContent, extra = {}, format = 'musicxml') => {
  document.body.innerHTML = '<div id="score-container"></div>';
  ChScore.prototype._drawScore = function () {};
  const score = new ChScore('#score-container');
  await score.load(format, {
    scoreContent: scoreContent,
    midiNoteSequence: buildFixedMock(0),
    ...extra,
  });
  return score;
};

const songs = [
  ['How Great the Wisdom (SATB, two staves)', sampleMusicXmlHGW],
  ['It Is Well (melody over accompaniment)', sampleMusicXmlIIW],
  ['This Little Light (melody with chords)', sampleMusicXmlTLL],
  ['Two-Part (two melody lines)', sampleMusicXmlTwoPart],
];

describe('parts and sections round-trip through their templates', { timeout: 60000 }, () => {
  afterAll(() => { ChScore.prototype._drawScore = origDrawScore; });

  for (const [label, content] of songs) {
    describe(label, () => {
      let derived;
      // The score reloaded from its own parts template, which two of the tests below read:
      // one for the parts it rebuilt, one for the template it reports back
      let rebuiltFromPartsTemplate;

      beforeAll(async () => {
        const score = await load(content);
        derived = {
          templates: { ...score._scoreData.templates },
          partsTemplate: score._scoreData.templates.partsTemplateCp,
          sectionsTemplate: score._scoreData.templates.sectionsTemplateCp,
          parts: JSON.parse(JSON.stringify(score._scoreData.parts)),
          sections: JSON.parse(JSON.stringify(score._scoreData.sections)),
          partsShape: shapeParts(score._scoreData.parts),
          sectionsShape: shapeSections(score._scoreData.sections),
          lyricLinesTemplate: score._scoreData.templates.lyricLinesTemplateMb,
          chordPositionTemplate: score._scoreData.templates.lyricLinesTemplateCp,
          lyricsText: score.getLyrics(),
          numChordPositions: score._scoreData.numChordPositions,
          partsTemplateMeasureBeat: score._scoreData.templates.partsTemplateMb,
          sectionsTemplateMeasureBeat: score._scoreData.templates.sectionsTemplateMb,
          splitMeasures: score._scoreData.measures
            .filter(measure => measure.subMeasureIds.length > 1)
            .map(measure => ({
              measureNumber: measure.measureNumber,
              beatsInFirstSubMeasure:
                score._scoreData.subMeasuresById[measure.subMeasureIds[0]].durationQ
                  / (4 / measure.timeSignature[1]),
            })),
        };
        rebuiltFromPartsTemplate = await load(content, { partsTemplate: derived.partsTemplate });
      });

      it('should report every template in both forms when nothing is given', () => {
        // All of them, whatever was handed in -- that is what makes them storable
        expect(Object.keys(derived.templates).sort()).toEqual([
          'lyricLinesTemplateCp', 'lyricLinesTemplateInput', 'lyricLinesTemplateMb',
          'partsTemplateCp', 'partsTemplateInput', 'partsTemplateMb',
          'sectionsTemplateCp', 'sectionsTemplateInput', 'sectionsTemplateMb',
        ]);
        expect(derived.partsTemplate).toBeTruthy();
        expect(derived.sectionsTemplate).toBeTruthy();
        expect(derived.partsTemplateMeasureBeat).toBeTruthy();
        expect(derived.sectionsTemplateMeasureBeat).toBeTruthy();
        // Nothing was given, so there is nothing to report back as input
        expect(derived.templates.partsTemplateInput).toBeNull();
        expect(derived.templates.sectionsTemplateInput).toBeNull();
        expect(derived.templates.lyricLinesTemplateInput).toBeNull();
      });

      it('should report the same parts template when the parts object is given', async () => {
        const score = await load(content, { parts: derived.parts });
        expect(score._scoreData.templates.partsTemplateCp).toBe(derived.partsTemplate);
      });

      it('should derive the same parts from MEI with no @dur.ppq', async () => {
        const mei = (await load(content))._scoreData.meiStringOriginal.replace(/ dur\.ppq="\d+"/g, '');
        const score = await load(mei, {}, 'mei');
        expect(score._scoreData.templates.partsTemplateCp).toBe(derived.partsTemplate);
      });

      it('should report the same sections template when the sections object is given', async () => {
        const score = await load(content, { sections: derived.sections });
        expect(score._scoreData.templates.sectionsTemplateCp).toBe(derived.sectionsTemplate);
      });

      it('should rebuild the same parts from its own parts template', () => {
        expect(shapeParts(rebuiltFromPartsTemplate._scoreData.parts)).toEqual(derived.partsShape);
      });

      it('should rebuild the same sections from its own sections template', async () => {
        const score = await load(content, { sectionsTemplate: derived.sectionsTemplate });
        expect(shapeSections(score._scoreData.sections)).toEqual(derived.sectionsShape);
      });

      it('should report a template the caller gave back in both forms', () => {
        // Not echoed into Cp/Mb: those describe the parts that were built, so a caller who
        // supplied one form gets both, resolved against this engraving. What they wrote comes
        // back untouched beside them.
        expect(rebuiltFromPartsTemplate._scoreData.templates.partsTemplateCp)
          .toBe(derived.partsTemplate);
        expect(rebuiltFromPartsTemplate._scoreData.templates.partsTemplateMb)
          .toBe(derived.partsTemplateMeasureBeat);
        expect(rebuiltFromPartsTemplate._scoreData.templates.partsTemplateInput)
          .toBe(derived.partsTemplate);
      });

      it('should report a supplied template verbatim, in the form it was written', async () => {
        // The measure+beat spelling of the same parts: what comes back as input is what went
        // in, not the chord-position form the score resolved it to
        const score = await load(content, { partsTemplate: derived.partsTemplateMeasureBeat });
        expect(score._scoreData.templates.partsTemplateInput)
          .toBe(derived.partsTemplateMeasureBeat);
        expect(score._scoreData.templates.partsTemplateCp).toBe(derived.partsTemplate);
      });

      it('should report a lyric lines template as measure and beat', () => {
        // Not every fixture has enough words to divide, so a song with no breaks reports
        // none; one that has any writes them portably
        if (!derived.lyricLinesTemplate) return;
        expect(derived.lyricLinesTemplate).toMatch(/^[^;]+@[\d.]+/);
      });

      it('should break the same lines from its own lyric lines template', async () => {
        if (!derived.lyricLinesTemplate) return;
        const score = await load(content, { lyricLinesTemplate: derived.lyricLinesTemplate });
        expect(score.getLyrics()).toBe(derived.lyricsText);
      });

      it('should break the same lines from the chord-position form of it', async () => {
        if (!derived.lyricLinesTemplate) return;
        const score = await load(content, { lyricLinesTemplate: derived.chordPositionTemplate });
        expect(score.getLyrics()).toBe(derived.lyricsText);
      });

      it('should name the same breaks in both forms', async () => {
        if (!derived.lyricLinesTemplate) return;
        const score = await load(content);
        const asChordPositions = (template) => score
          ._parseLyricLinesTemplate(template)
          .map(entry => [entry.chordPosition, (entry.lyricLineIds ?? []).join(',')]);
        expect(asChordPositions(derived.chordPositionTemplate))
          .toEqual(asChordPositions(derived.lyricLinesTemplate));
      });

      it('should break the same lines from a function returning its own template', async () => {
        if (!derived.lyricLinesTemplate) return;
        const calls = [];
        const score = await load(content, {
          lyricLinesTemplate: (stanzas) => { calls.push(stanzas); return derived.chordPositionTemplate; },
        });
        expect(calls).toHaveLength(1);
        expect(score.getLyrics()).toBe(derived.lyricsText);
        expect(score._scoreData.templates.lyricLinesTemplateInput).toBe(derived.chordPositionTemplate);
      });

      it('should hand a template function each stanza with its words and positions', async () => {
        let given = null;
        await load(content, { lyricLinesTemplate: (stanzas) => { given = stanzas; return null; } });
        expect(given.length).toBeGreaterThan(0);
        for (const stanza of given) {
          expect(Object.keys(stanza).sort()).toEqual(['lyricLineId', 'type', 'words']);
          expect(stanza.words.length).toBeGreaterThan(0);
          for (const word of stanza.words) {
            expect(word.text).toEqual(expect.any(String));
            expect(Number.isInteger(word.chordPosition)).toBe(true);
          }
        }
      });

      it('should work out the lines as usual when a template function answers nothing or fails', async () => {
        const empty = await load(content, { lyricLinesTemplate: () => null });
        expect(empty.getLyrics()).toBe(derived.lyricsText);
        expect(empty._scoreData.templates.lyricLinesTemplateInput).toBeNull();
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
          const failing = await load(content, { lyricLinesTemplate: () => { throw new Error('no model'); } });
          expect(failing.getLyrics()).toBe(derived.lyricsText);
        } finally {
          warn.mockRestore();
        }
      });

      it('should rebuild the same parts from the measure+beat form of its template', async () => {
        const score = await load(content, { partsTemplate: derived.partsTemplateMeasureBeat });
        expect(shapeParts(score._scoreData.parts)).toEqual(derived.partsShape);
      });

      it('should rebuild the same sections from the measure+beat form of its template', async () => {
        const score = await load(content, { sectionsTemplate: derived.sectionsTemplateMeasureBeat });
        expect(shapeSections(score._scoreData.sections)).toEqual(derived.sectionsShape);
      });

      it('should write a range running to the end of the song without naming a position', () => {
        // This score's count of chord positions is not another engraving's, so the portable
        // form says 'to the end' instead. The exact form keeps the number.
        // A range's end is followed by ')' or by its staff numbers
        const endsAtSongEnd = new RegExp(`-${derived.numChordPositions}[)\\[]`);
        if (!endsAtSongEnd.test(derived.sectionsTemplate)) return;
        // An open end is followed by whatever comes next in the range: ')', its staff
        // numbers, or its lyric location
        expect(derived.sectionsTemplateMeasureBeat).toMatch(/-[)[:]/);
        expect(derived.sectionsTemplate).not.toMatch(/-[)[:]/);
      });

      it('should read a range bound left out as the edge of the song', async () => {
        const score = await load(content, { sectionsTemplate: 'V(-)' });
        const [range] = score._scoreData.sections[0].chordPositionRanges;
        expect([range.start, range.end]).toEqual([0, score._scoreData.numChordPositions]);
      });

      it('should ignore a template naming a position outside the song', async () => {
        // A template written against a longer engraving of the same song describes that one,
        // not this, so the sections are derived as if no template had been given
        const beyond = derived.numChordPositions + 500;
        for (const sectionsTemplate of [`V(0-${beyond})`, 'V(0@1-999@1)']) {
          const score = await load(content, { sectionsTemplate });
          expect(score._scoreData.templates.sectionsTemplateCp).toBe(derived.sectionsTemplate);
        }
      });

      it('should read an empty parts template as none given', async () => {
        const score = await load(content, { partsTemplate: '' });
        expect(score._scoreData.templates.partsTemplateCp).toBe(derived.partsTemplate);
      });

      it('should ignore a parts or lyric lines template naming a measure outside the song', async () => {
        const score = await load(content, {
          partsTemplate: `999@1:${derived.partsTemplate}`, lyricLinesTemplate: '999@1',
        });
        expect(score._scoreData.templates.partsTemplateCp).toBe(derived.partsTemplate);
        expect(score._parseLyricLinesTemplate('999@1')).toBeNull();
      });

      it('should move a measure+beat position partway through a word to where it starts', async () => {
        const score = await load(content);
        const index = score._templateSyllableIndex();
        // A syllable continuing a word whose previous syllable on its line opens one
        const found = [...index.byLine.entries()].flatMap(([lineId, positions]) =>
          positions.slice(1).map((at, i) => ({ lineId, at, before: positions[i] })))
          .find(({ at, before }) =>
            (index.byChordPosition.get(at) ?? []).every(syllable => !syllable.opensWord)
            && (index.byChordPosition.get(before) ?? []).every(syllable => syllable.opensWord));
        if (!found) return;
        const measureBeat = score._writeTemplatePosition(found.at, 'measure-beat');
        const resolve = (text) => score._resolveTemplatePosition(text, score._scoreData.numChordPositions,
          { syllableIndex: () => index, lyricLineIds: [found.lineId] });
        expect(resolve(measureBeat)).toBe(found.before);
        // A chord position is exact against its own score, so it stays where it is written
        expect(resolve(String(found.at))).toBe(found.at);
      });

      it('should write measure numbers without a sub-measure letter', () => {
        // A measure written in more than one sub-measure is still one measure, so it is
        // written `14@4` and nothing a caller stores has to know the engraving split it
        expect(derived.partsTemplateMeasureBeat + derived.sectionsTemplateMeasureBeat
          + (derived.lyricLinesTemplate ?? '')).not.toMatch(/\d[a-z]@/);
      });

      it('should carry a beat past the end of a sub-measure into the next', async () => {
        if (derived.splitMeasures.length === 0) return;
        const score = await load(content);
        for (const { measureNumber, beatsInFirstSubMeasure } of derived.splitMeasures) {
          // A measure written in more than one sub-measure is addressed only by the measure's
          // own number: the beat counts from its start and runs on into the next sub-measure
          const carried = score._measureBeatToChordPosition(
            measureNumber, beatsInFirstSubMeasure + 1);
          expect(carried).toBeGreaterThan(score._measureBeatToChordPosition(measureNumber, 1));
          // A sub-measure has no spelling of its own, so a lettered number addresses nothing
          expect(score._measureBeatToChordPosition(`${measureNumber}b`, 1)).toBeNull();
        }
      });

      it('should report a lyric lines template the caller gave back in both forms', async () => {
        if (!derived.lyricLinesTemplate) return;
        const score = await load(content, { lyricLinesTemplate: derived.chordPositionTemplate });
        expect(score._scoreData.templates.lyricLinesTemplateCp).toBe(derived.chordPositionTemplate);
        expect(score._scoreData.templates.lyricLinesTemplateMb).toBe(derived.lyricLinesTemplate);
        expect(score._scoreData.templates.lyricLinesTemplateInput)
          .toBe(derived.chordPositionTemplate);
      });
    });
  }
});

describe('optional line breaks (<wbr>) round-trip through the lyric lines template', { timeout: 60000 }, () => {
  afterAll(() => { ChScore.prototype._drawScore = origDrawScore; });

  it('should read a `?` position as an optional break', async () => {
    const score = await load(sampleMusicXmlTLL);
    const entries = score._parseLyricLinesTemplate('2@1; 3@1?; 4@1?[1.2]');
    expect(entries.map(entry => entry.optional)).toEqual([false, true, true]);
    expect(entries[2].lyricLineIds).toEqual(['1.2']);
    expect(score._writeLyricLinesTemplate(entries, 'measure-beat')).toBe('2@1; 3@1?; 4@1?[1.2]');
  });

  it('should write lyrics given with a <wbr> as a `?` position, and a `?` position as <wbr>', async () => {
    const derived = await load(sampleMusicXmlTLL);
    const lyrics = derived.getLyrics();
    // One line break made optional: the line joins the next, divided by a <wbr>
    const lines = lyrics.split('\n');
    const isWords = (line) => Boolean(line) && !line.startsWith('[');
    const at = lines.findIndex((line, i) => i > 0 && isWords(line) && isWords(lines[i - 1]));
    expect(at).toBeGreaterThan(0);
    const withOptional = [...lines.slice(0, at - 1), `${lines[at - 1]} <wbr>${lines[at]}`, ...lines.slice(at + 1)]
      .join('\n');

    // The lyrics given: the break comes back as an optional position, the rest unchanged
    const given = await load(sampleMusicXmlTLL, { lyricsText: withOptional });
    const template = given._scoreData.templates.lyricLinesTemplateMb;
    expect(template).toMatch(/\?/);
    expect(given.getLyrics()).toBe(withOptional);
    const plain = (entries) => entries.map(entry => `${entry.chordPosition}${entry.optional ? '?' : ''}`);
    const original = plain(derived._parseLyricLinesTemplate(derived._scoreData.templates.lyricLinesTemplateMb));
    const optional = plain(given._parseLyricLinesTemplate(template)).filter(entry => entry.endsWith('?'));
    expect(optional).toHaveLength(1);
    expect(original).toContain(optional[0].slice(0, -1));

    // The template given: the same lyrics, <wbr> and all, and the same template reported back
    const applied = await load(sampleMusicXmlTLL, { lyricLinesTemplate: template });
    expect(applied.getLyrics()).toBe(withOptional);
    expect(applied._scoreData.templates.lyricLinesTemplateMb).toBe(template);
  });
});
