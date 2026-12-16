/**
 * Tests: Utility functions and template parsing.
 *
 * Covers: _getKeySignatures, _normalizeParts, _buildPartsFromTemplate, _binaryFind,
 * _bisectLeft, _qstampToTstamp, _getMidiDuration, _debounce, _isThrottled,
 * _getQpmAtTime, _normalizeChordSets, _markSingleLineChordPositions,
 * _markHelpTextLyrics, _normalizeLyricVerseNumbers, _getInlineVerseNumbers
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import './setup.js';
import { initChScore, setupStandardHooks, resetScoreState } from './helpers.js';
import { sampleMusicXmlHGW as sampleMusicXml, sampleMusicXmlTLL as sampleMusicXml2 } from './song-data.js';

let ChScore, origDrawScore;

beforeAll(async () => {
  ({ ChScore, origDrawScore } = await initChScore());
});

setupStandardHooks();

// ============================================================
// Key Signatures
// ============================================================
describe('_getKeySignatures()', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  it('should return major key signatures by default', () => {
    const keys = score._getKeySignatures();
    expect(keys).toBeDefined();
    expect(keys['c-major']).toBeDefined();
    expect(keys['c-major'].tonality).toBe('major');
    expect(keys['c-major'].name).toBe('C major');
  });

  it('should return 15 major key signatures', () => {
    const keys = score._getKeySignatures('major');
    expect(Object.keys(keys).length).toBe(15);
  });

  it('should return 15 minor key signatures', () => {
    const keys = score._getKeySignatures('minor');
    expect(Object.keys(keys).length).toBe(15);
  });

  it('should include expected major keys', () => {
    const keys = score._getKeySignatures('major');
    const expectedKeys = [
      'g-flat-major', 'g-major', 'a-flat-major', 'a-major',
      'b-flat-major', 'b-major', 'c-flat-major', 'c-major',
      'c-sharp-major', 'd-flat-major', 'd-major', 'e-flat-major',
      'e-major', 'f-major', 'f-sharp-major',
    ];
    for (const key of expectedKeys) {
      expect(keys[key]).toBeDefined();
    }
  });

  it('should include expected minor keys', () => {
    const keys = score._getKeySignatures('minor');
    const expectedKeys = [
      'g-minor', 'g-sharp-minor', 'g-flat-minor', 'a-minor',
      'a-sharp-minor', 'b-flat-minor', 'b-minor', 'c-minor',
      'c-sharp-minor', 'd-minor', 'd-sharp-minor', 'e-flat-minor',
      'e-minor', 'f-minor', 'f-sharp-minor',
    ];
    for (const key of expectedKeys) {
      expect(keys[key]).toBeDefined();
    }
  });

  it('should have MIDI pitch values for each key', () => {
    const majorKeys = score._getKeySignatures('major');
    for (const [id, info] of Object.entries(majorKeys)) {
      expect(info.midiPitch).toBeGreaterThanOrEqual(54);
      expect(info.midiPitch).toBeLessThanOrEqual(66);
    }
  });

  it('should have consistent properties for each key', () => {
    const majorKeys = score._getKeySignatures('major');
    for (const [id, info] of Object.entries(majorKeys)) {
      expect(info).toHaveProperty('mxlFifths');
      expect(info).toHaveProperty('meiSig');
      expect(info).toHaveProperty('meiPnameAccid');
      expect(info).toHaveProperty('midiPitch');
      expect(info).toHaveProperty('tonality');
      expect(info).toHaveProperty('name');
    }
  });

  it('C major should have 0 fifths and MIDI pitch 60', () => {
    const keys = score._getKeySignatures('major');
    expect(keys['c-major'].mxlFifths).toBe('0');
    expect(keys['c-major'].midiPitch).toBe(60);
    expect(keys['c-major'].meiSig).toBe('0');
  });

  it('A minor should have 0 fifths and MIDI pitch 57', () => {
    const keys = score._getKeySignatures('minor');
    expect(keys['a-minor'].mxlFifths).toBe('0');
    expect(keys['a-minor'].midiPitch).toBe(57);
  });
});

// ============================================================
// Normalize Parts (_normalizeParts)
// ============================================================
describe('_normalizeParts()', () => {
  let score;

  beforeEach(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
    score._suppliedTemplates = { parts: null, sections: null, lyricLines: null };
    score._scoreData = {
      parts: [],
      partsById: null,
      staffNumbers: [1, 2],
      numChordPositions: 64,
      features: { hasLyrics: true },
      // An engraving with nothing to read parts off, which is the case these cover:
      // _derivePartsTemplate finds no staffDef and _normalizeParts falls back to its
      // default melody + accompaniment. Real _scoreData always carries the parsed MEI.
      meiParsed: new DOMParser().parseFromString('<music/>', 'text/xml'),
    };
  });

  // ── Derived template (no parts, no template) ──
  //
  // There is no template-less fallback: _derivePartsTemplate always names something, so
  // every part here comes from _buildPartsFromTemplate, which its own describes cover.

  it('should derive a template from the engraving when none was given', () => {
    score._normalizeParts();
    expect(score._convertPartsToTemplate(score._scoreData.parts)).toBeTruthy();
  });

  it('should call a score with nothing sung in it instrumental', () => {
    // The fixture's engraving has no staffDef to read a singing part off
    score._normalizeParts();
    expect(score._convertPartsToTemplate(score._scoreData.parts)).toBe('I');
    expect(score._scoreData.parts.map(p => p.partId)).toContain('instrumental');
  });

  it('should build its parts from the template it derived', () => {
    score._normalizeParts();
    const fromTemplate = score._buildPartsFromTemplate(
      score._convertPartsToTemplate(score._scoreData.parts), score._scoreData.staffNumbers,
      score._scoreData.numChordPositions, score._scoreData.features.hasLyrics);
    expect(score._scoreData.parts.map(p => p.partId)).toEqual(fromTemplate.map(p => p.partId));
  });

  // ── supplied template branch ──

  it('should delegate to _buildPartsFromTemplate when a parts template is supplied', () => {
    score._suppliedTemplates.parts = 'SATB';
    score._normalizeParts();
    const partIds = score._scoreData.parts.map(p => p.partId);
    expect(partIds).toContain('soprano');
    expect(partIds).toContain('alto');
    expect(partIds).toContain('tenor');
    expect(partIds).toContain('bass');
  });

  it('should pass staffNumbers and numChordPositions to _buildPartsFromTemplate', () => {
    score._suppliedTemplates.parts = 'Unison';
    score._scoreData.staffNumbers = [1, 2, 3];
    score._normalizeParts();
    const accompaniment = score._scoreData.parts.find(p => p.partId === 'accompaniment');
    expect(accompaniment).toBeDefined();
  });

  // ── Explicit parts branch ──

  it('should keep existing parts when parts array is non-empty', () => {
    const customParts = [
      { partId: 'custom-voice', name: 'Custom Voice', isVocal: true, chordPositionRefs: { 0: { isMelody: true, staffNumbers: [1], lyricLineIds: null } } },
    ];
    score._scoreData.parts = customParts;
    score._normalizeParts();
    expect(score._scoreData.parts).toEqual(customParts);
  });

  it('should prefer explicit parts over a supplied parts template', () => {
    const customParts = [
      { partId: 'custom', name: 'Custom', isVocal: true, chordPositionRefs: {} },
    ];
    score._scoreData.parts = customParts;
    score._suppliedTemplates.parts = 'SATB';
    score._normalizeParts();
    expect(score._scoreData.parts.length).toBe(1);
    expect(score._scoreData.parts[0].partId).toBe('custom');
  });

  // ── partsById ──

  it('should populate partsById from the resulting parts', () => {
    score._normalizeParts();
    expect(score._scoreData.partsById).toBeDefined();
    for (const part of score._scoreData.parts) {
      expect(score._scoreData.partsById[part.partId]).toBe(part);
    }
  });

  it('should populate partsById when using a template', () => {
    score._suppliedTemplates.parts = 'SATB';
    score._normalizeParts();
    expect(score._scoreData.partsById['soprano']).toBeDefined();
    expect(score._scoreData.partsById['alto']).toBeDefined();
    expect(score._scoreData.partsById['tenor']).toBeDefined();
    expect(score._scoreData.partsById['bass']).toBeDefined();
  });

  it('should populate partsById when using explicit parts', () => {
    score._scoreData.parts = [
      { partId: 'voice-a', name: 'A' },
      { partId: 'voice-b', name: 'B' },
    ];
    score._normalizeParts();
    expect(score._scoreData.partsById['voice-a']).toBe(score._scoreData.parts[0]);
    expect(score._scoreData.partsById['voice-b']).toBe(score._scoreData.parts[1]);
  });
});

// ============================================================
// Parts Template Parsing (_buildPartsFromTemplate)
// ============================================================
describe('_buildPartsFromTemplate()', () => {
  let score;
  const staffNumbers = [1, 2];
  const numChordPositions = 64;
  const hasLyrics = true;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  it('should parse SATB template into 4 parts + accompaniment', () => {
    const parts = score._buildPartsFromTemplate('SATB', staffNumbers, numChordPositions, hasLyrics);
    const partIds = parts.map(p => p.partId);
    expect(partIds).toContain('soprano');
    expect(partIds).toContain('alto');
    expect(partIds).toContain('tenor');
    expect(partIds).toContain('bass');
  });

  it('should assign soprano and alto to staff 1, tenor and bass to staff 2 for SATB', () => {
    const parts = score._buildPartsFromTemplate('SATB', staffNumbers, numChordPositions, hasLyrics);
    const soprano = parts.find(p => p.partId === 'soprano');
    const alto = parts.find(p => p.partId === 'alto');
    const tenor = parts.find(p => p.partId === 'tenor');
    const bass = parts.find(p => p.partId === 'bass');

    expect(soprano.chordPositionRefs[0].staffNumbers).toContain(1);
    expect(alto.chordPositionRefs[0].staffNumbers).toContain(1);
    expect(tenor.chordPositionRefs[0].staffNumbers).toContain(2);
    expect(bass.chordPositionRefs[0].staffNumbers).toContain(2);
  });

  it('should mark soprano as melody in SATB', () => {
    const parts = score._buildPartsFromTemplate('SATB', staffNumbers, numChordPositions, hasLyrics);
    const soprano = parts.find(p => p.partId === 'soprano');
    expect(soprano.chordPositionRefs[0].isMelody).toBe(true);
  });

  it('should mark non-melody parts correctly in SATB', () => {
    const parts = score._buildPartsFromTemplate('SATB', staffNumbers, numChordPositions, hasLyrics);
    for (const part of parts) {
      if (part.partId !== 'soprano' && part.partId !== 'accompaniment') {
        expect(part.chordPositionRefs[0].isMelody).toBe(false);
      }
    }
  });

  // Parameterized: single-staff melody templates. 'Melody' is the tune on its own —
  // unlike 'Unison' and 'Solo', no accompaniment part comes with it.
  it.each([
    ['Unison', [1], ['melody', 'accompaniment']],
    ['Melody', [1], ['melody']],
    ['Solo', [1], ['melody', 'accompaniment']],
  ])('should parse %s template into %j', (template, staves, expected) => {
    const parts = score._buildPartsFromTemplate(template, staves, numChordPositions, hasLyrics);
    expect(parts.map(p => p.partId)).toEqual(expected);
  });

  it('should parse Two-Part template into two parts on separate staves', () => {
    const parts = score._buildPartsFromTemplate('Two-Part', staffNumbers, numChordPositions, hasLyrics);
    const partParts = parts.filter(p => p.partId.startsWith('part'));
    expect(partParts.length).toBe(2);
    const staff1 = partParts[0].chordPositionRefs[0].staffNumbers;
    const staff2 = partParts[1].chordPositionRefs[0].staffNumbers;
    expect(staff1).not.toEqual(staff2);
  });

  it('should parse Duet template into two parts on the same staff', () => {
    const parts = score._buildPartsFromTemplate('Duet', [1], numChordPositions, hasLyrics);
    const partParts = parts.filter(p => p.partId.startsWith('part'));
    expect(partParts.length).toBe(2);
    expect(partParts[0].chordPositionRefs[0].staffNumbers).toContain(1);
    expect(partParts[1].chordPositionRefs[0].staffNumbers).toContain(1);
  });

  it('should parse TTBB template', () => {
    const parts = score._buildPartsFromTemplate('TTBB', staffNumbers, numChordPositions, hasLyrics);
    const partIds = parts.map(p => p.partId);
    expect(partIds).toContain('tenor-1');
    expect(partIds).toContain('tenor-2');
    expect(partIds).toContain('bass-1');
    expect(partIds).toContain('bass-2');
  });

  it('should parse SSAA template', () => {
    const parts = score._buildPartsFromTemplate('SSAA', staffNumbers, numChordPositions, hasLyrics);
    const partIds = parts.map(p => p.partId);
    expect(partIds).toContain('soprano-1');
    expect(partIds).toContain('soprano-2');
    expect(partIds).toContain('alto-1');
    expect(partIds).toContain('alto-2');
  });

  it('should handle melody part override with # syntax', () => {
    const parts = score._buildPartsFromTemplate('TT+BB#T2', staffNumbers, numChordPositions, hasLyrics);
    const tenor2 = parts.find(p => p.partId === 'tenor-2');
    expect(tenor2).toBeDefined();
    expect(tenor2.chordPositionRefs[0].isMelody).toBe(true);
  });

  it('should handle chord position changes with ; delimiter', () => {
    const parts = score._buildPartsFromTemplate('0:Unison; 39:SA+TB', staffNumbers, numChordPositions, hasLyrics);
    const melody = parts.find(p => p.partId === 'melody');
    expect(melody).toBeDefined();
    expect(melody.chordPositionRefs[0]).toBeDefined();
    const soprano = parts.find(p => p.partId === 'soprano');
    expect(soprano).toBeDefined();
    expect(soprano.chordPositionRefs[39]).toBeDefined();
  });

  it('should mark vocal parts as isVocal=true', () => {
    const parts = score._buildPartsFromTemplate('SATB', staffNumbers, numChordPositions, hasLyrics);
    const vocalParts = parts.filter(p => ['soprano', 'alto', 'tenor', 'bass'].includes(p.partId));
    for (const part of vocalParts) {
      expect(part.isVocal).toBe(true);
    }
  });

  it('should mark accompaniment as isVocal=false when present', () => {
    const parts = score._buildPartsFromTemplate('SATB', [1, 2, 3], numChordPositions, hasLyrics);
    const accompaniment = parts.find(p => p.partId === 'accompaniment');
    expect(accompaniment).toBeDefined();
    expect(accompaniment.isVocal).toBe(false);
  });

  it('should place accompaniment last in the parts list when present', () => {
    const parts = score._buildPartsFromTemplate('SATB', [1, 2, 3], numChordPositions, hasLyrics);
    const lastPart = parts[parts.length - 1];
    expect(lastPart.partId).toBe('accompaniment');
  });

  it('should not create extra parts when template fills all staves', () => {
    const parts = score._buildPartsFromTemplate('SATB', staffNumbers, numChordPositions, hasLyrics);
    const accompaniment = parts.find(p => p.partId === 'accompaniment');
    expect(accompaniment).toBeUndefined();
  });

  it('should pad with C (accompaniment) when hasLyrics is true and extra staves exist', () => {
    const parts = score._buildPartsFromTemplate('SA+TB', [1, 2, 3], numChordPositions, true);
    const accompaniment = parts.find(p => p.partId === 'accompaniment');
    expect(accompaniment).toBeDefined();
  });

  it('should pad with I (instrumental) when hasLyrics is false and extra staves exist', () => {
    const parts = score._buildPartsFromTemplate('SA+TB', [1, 2, 3], numChordPositions, false);
    const instrumental = parts.find(p => p.partId === 'instrumental');
    expect(instrumental).toBeDefined();
  });

  it('should parse Descant template', () => {
    const parts = score._buildPartsFromTemplate('Descant+Unison', staffNumbers, numChordPositions, hasLyrics);
    const partIds = parts.map(p => p.partId);
    expect(partIds).toContain('descant');
    expect(partIds).toContain('melody');
  });

  it('should generate correct part names from part IDs', () => {
    const parts = score._buildPartsFromTemplate('SATB', staffNumbers, numChordPositions, hasLyrics);
    const soprano = parts.find(p => p.partId === 'soprano');
    expect(soprano.name).toBe('Soprano');
    const alto = parts.find(p => p.partId === 'alto');
    expect(alto.name).toBe('Alto');
  });

  it('should generate numbered part names for split parts', () => {
    const parts = score._buildPartsFromTemplate('TTBB', staffNumbers, numChordPositions, hasLyrics);
    const tenor1 = parts.find(p => p.partId === 'tenor-1');
    expect(tenor1.name).toBe('Tenor 1');
    const bass2 = parts.find(p => p.partId === 'bass-2');
    expect(bass2.name).toBe('Bass 2');
  });
});

// ============================================================
// _buildPartsFromTemplate() — AATT
// ============================================================
describe('_buildPartsFromTemplate() — AATT', () => {
  let score;
  const staffNumbers = [1, 2];
  const numChordPositions = 64;
  const hasLyrics = true;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  it('should parse AATT into AA+TT (4 parts)', () => {
    const parts = score._buildPartsFromTemplate('AATT', staffNumbers, numChordPositions, hasLyrics);
    const partIds = parts.map(p => p.partId);
    expect(partIds).toContain('alto-1');
    expect(partIds).toContain('alto-2');
    expect(partIds).toContain('tenor-1');
    expect(partIds).toContain('tenor-2');
  });

  it('should assign alto parts to staff 1 and tenor parts to staff 2', () => {
    const parts = score._buildPartsFromTemplate('AATT', staffNumbers, numChordPositions, hasLyrics);
    const alto1 = parts.find(p => p.partId === 'alto-1');
    const alto2 = parts.find(p => p.partId === 'alto-2');
    const tenor1 = parts.find(p => p.partId === 'tenor-1');
    const tenor2 = parts.find(p => p.partId === 'tenor-2');
    expect(alto1.chordPositionRefs[0].staffNumbers).toContain(1);
    expect(alto2.chordPositionRefs[0].staffNumbers).toContain(1);
    expect(tenor1.chordPositionRefs[0].staffNumbers).toContain(2);
    expect(tenor2.chordPositionRefs[0].staffNumbers).toContain(2);
  });

  it('should mark alto-1 as the melody', () => {
    const parts = score._buildPartsFromTemplate('AATT', staffNumbers, numChordPositions, hasLyrics);
    const alto1 = parts.find(p => p.partId === 'alto-1');
    expect(alto1.chordPositionRefs[0].isMelody).toBe(true);
  });
});

// ============================================================
// _buildPartsFromTemplate() — full-word normalizations
// ============================================================
describe('_buildPartsFromTemplate() — full-word normalizations', () => {
  let score;
  const numChordPositions = 64;
  const hasLyrics = true;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  // Parameterized: single-word template normalizations
  it.each([
    ['Soprano', 'soprano'],
    ['Alto', 'alto'],
    ['Tenor', 'tenor'],
    ['Bass', 'bass'],
  ])('should normalize "%s" to %s part', (template, expectedPartId) => {
    const parts = score._buildPartsFromTemplate(template, [1], numChordPositions, hasLyrics);
    expect(parts.map(p => p.partId)).toContain(expectedPartId);
  });

  it('should normalize "Obbligato" to obbligato part', () => {
    const parts = score._buildPartsFromTemplate('Obbligato', [1], numChordPositions, hasLyrics);
    expect(parts.map(p => p.partId)).toContain('obbligato');
  });

  it('should normalize "Accompaniment" to accompaniment-only part', () => {
    const parts = score._buildPartsFromTemplate('Accompaniment', [1], numChordPositions, hasLyrics);
    expect(parts.map(p => p.partId)).toContain('accompaniment');
  });
});

// ============================================================
// _buildPartsFromTemplate() — multi-segment melody switching
// ============================================================
describe('_buildPartsFromTemplate() — multi-segment melody switching', () => {
  let score;
  const staffNumbers = [1, 2];
  const numChordPositions = 64;
  const hasLyrics = true;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  it('should handle 3-segment melody change: 0:SA+TB#S; 24:SA+TB#T; 36:SA+TB#S', () => {
    const parts = score._buildPartsFromTemplate('0:SA+TB#S; 24:SA+TB#T; 36:SA+TB#S', staffNumbers, numChordPositions, hasLyrics);

    const soprano = parts.find(p => p.partId === 'soprano');
    const tenor = parts.find(p => p.partId === 'tenor');

    expect(soprano.chordPositionRefs[0].isMelody).toBe(true);
    expect(tenor.chordPositionRefs[24].isMelody).toBe(true);
    expect(soprano.chordPositionRefs[36].isMelody).toBe(true);
  });

  it('should handle repeated template: 0:SS+A#S1; 35:SS+A#S1', () => {
    const parts = score._buildPartsFromTemplate('0:SS+A#S1; 35:SS+A#S1', [1, 2], numChordPositions, hasLyrics);

    const soprano1 = parts.find(p => p.partId === 'soprano-1');
    expect(soprano1).toBeDefined();
    expect(soprano1.chordPositionRefs[0].isMelody).toBe(true);
    expect(soprano1.chordPositionRefs[35].isMelody).toBe(true);
  });
});

// ============================================================
// Utility: _binaryFind()
// ============================================================
describe('_binaryFind()', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  it('should find last value <= target (last-lte) in simple array', () => {
    const arr = [1, 3, 5, 7, 9];
    const result = score._binaryFind(arr, 6, { findType: 'last-lte' });
    expect(result).toBe(5);
  });

  it('should find exact match with last-lte', () => {
    const arr = [1, 3, 5, 7, 9];
    const result = score._binaryFind(arr, 5, { findType: 'last-lte' });
    expect(result).toBe(5);
  });

  it('should find first value >= target (first-gte)', () => {
    const arr = [1, 3, 5, 7, 9];
    const result = score._binaryFind(arr, 6, { findType: 'first-gte' });
    expect(result).toBe(7);
  });

  it('should find exact match with first-gte', () => {
    const arr = [1, 3, 5, 7, 9];
    const result = score._binaryFind(arr, 5, { findType: 'first-gte' });
    expect(result).toBe(5);
  });

  it('should return index when returnIndex=true', () => {
    const arr = [10, 20, 30, 40];
    const idx = score._binaryFind(arr, 25, { findType: 'last-lte', returnIndex: true });
    expect(idx).toBe(1);
  });

  it('should work with key parameter on objects', () => {
    const arr = [
      { time: 0, qpm: 120 },
      { time: 1.5, qpm: 100 },
      { time: 3.0, qpm: 80 },
    ];
    const result = score._binaryFind(arr, 2.0, { key: 'time', findType: 'last-lte' });
    expect(result).toEqual({ time: 1.5, qpm: 100 });
  });

  it('should return undefined (arr[-1]) when no element is <= target', () => {
    const arr = [5, 10, 15];
    const result = score._binaryFind(arr, 2, { findType: 'last-lte' });
    expect(result).toBeUndefined();
  });

  it('should return undefined (arr[-1]) when no element is >= target', () => {
    const arr = [5, 10, 15];
    const result = score._binaryFind(arr, 20, { findType: 'first-gte' });
    expect(result).toBeUndefined();
  });

  it('should handle single-element array', () => {
    expect(score._binaryFind([5], 5, { findType: 'last-lte' })).toBe(5);
    expect(score._binaryFind([5], 3, { findType: 'first-gte' })).toBe(5);
  });

  it('should handle empty array', () => {
    expect(score._binaryFind([], 5, { findType: 'last-lte' })).toBeUndefined();
  });

  it('should find last lte at the end of array', () => {
    const arr = [1, 2, 3, 4, 5];
    expect(score._binaryFind(arr, 100, { findType: 'last-lte' })).toBe(5);
  });

  it('should find first gte at the start of array', () => {
    const arr = [1, 2, 3, 4, 5];
    expect(score._binaryFind(arr, -10, { findType: 'first-gte' })).toBe(1);
  });
});

// ============================================================
// _binaryFind() — sort option
// ============================================================
describe('_binaryFind() — sort option', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  it('should sort array before searching when sort=true', () => {
    const arr = [9, 3, 7, 1, 5];
    const result = score._binaryFind(arr, 6, { findType: 'last-lte', sort: true });
    expect(result).toBe(5);
  });

  it('should sort by key when sort=true and key is specified', () => {
    const arr = [
      { time: 3.0, qpm: 80 },
      { time: 0, qpm: 120 },
      { time: 1.5, qpm: 100 },
    ];
    const result = score._binaryFind(arr, 2.0, { key: 'time', findType: 'last-lte', sort: true });
    expect(result).toEqual({ time: 1.5, qpm: 100 });
  });

  it('should work correctly with sort=true and first-gte', () => {
    const arr = [7, 1, 5, 9, 3];
    const result = score._binaryFind(arr, 6, { findType: 'first-gte', sort: true });
    expect(result).toBe(7);
  });
});

// ============================================================
// Utility: _bisectLeft()
// ============================================================
describe('_bisectLeft()', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  it('should return insertion point for target in sorted array', () => {
    const arr = [1, 3, 5, 7, 9];
    expect(score._bisectLeft(arr, 5)).toBe(2);
  });

  it('should return 0 when target is less than all elements', () => {
    const arr = [1, 3, 5, 7, 9];
    expect(score._bisectLeft(arr, 0)).toBe(0);
  });

  it('should return array length when target is greater than all elements', () => {
    const arr = [1, 3, 5, 7, 9];
    expect(score._bisectLeft(arr, 10)).toBe(5);
  });

  it('should return left insertion point for duplicate values', () => {
    const arr = [1, 3, 3, 3, 5];
    expect(score._bisectLeft(arr, 3)).toBe(1);
  });

  it('should return insertion point for value between elements', () => {
    const arr = [1, 3, 5, 7, 9];
    expect(score._bisectLeft(arr, 4)).toBe(2);
  });

  it('should return 0 for empty array', () => {
    expect(score._bisectLeft([], 5)).toBe(0);
  });
});

// ============================================================
// Utility: _qstampToTstamp()
// ============================================================
describe('_qstampToTstamp()', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  it('should return 1 for the first beat of a measure', () => {
    expect(score._qstampToTstamp(0, 0, 4)).toBe(1);
  });

  it('should return 2 for the second beat in 4/4 time', () => {
    expect(score._qstampToTstamp(1, 0, 4)).toBe(2);
  });

  it('should return 3 for the third beat in 4/4 time', () => {
    expect(score._qstampToTstamp(2, 0, 4)).toBe(3);
  });

  it('should handle time signature denominator of 8', () => {
    expect(score._qstampToTstamp(0.5, 0, 8)).toBe(2);
  });

  it('should handle non-zero measure start', () => {
    expect(score._qstampToTstamp(5, 4, 4)).toBe(2);
  });

  it('should handle time signature denominator of 2', () => {
    expect(score._qstampToTstamp(2, 0, 2)).toBe(2);
  });
});

// ============================================================
// Utility: _getMidiDuration()
// ============================================================
describe('_getMidiDuration()', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  it('should calculate duration in seconds from quarter note duration and QPM', () => {
    expect(score._getMidiDuration(1, 120)).toBe(0.5);
  });

  it('should calculate duration for 2 quarter notes at 120 QPM', () => {
    expect(score._getMidiDuration(2, 120)).toBe(1.0);
  });

  it('should calculate duration for half note at 60 QPM', () => {
    expect(score._getMidiDuration(2, 60)).toBe(2.0);
  });

  it('should handle fractional quarter note durations', () => {
    expect(score._getMidiDuration(0.5, 120)).toBe(0.25);
  });
});

// ============================================================
// Utility: _debounce()
// ============================================================
describe('_debounce()', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should delay function execution', () => {
    const fn = vi.fn();
    const debounced = score._debounce(fn, 100);

    debounced();
    expect(fn).not.toHaveBeenCalled();

    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledOnce();
  });

  it('should reset the timer on subsequent calls', () => {
    const fn = vi.fn();
    const debounced = score._debounce(fn, 100);

    debounced();
    vi.advanceTimersByTime(50);
    debounced();
    vi.advanceTimersByTime(50);
    expect(fn).not.toHaveBeenCalled();

    vi.advanceTimersByTime(50);
    expect(fn).toHaveBeenCalledOnce();
  });

  it('should pass arguments to the debounced function', () => {
    const fn = vi.fn();
    const debounced = score._debounce(fn, 100);

    debounced('arg1', 'arg2');
    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledWith('arg1', 'arg2');
  });
});

// ============================================================
// Utility: _isThrottled()
// ============================================================
describe('_isThrottled()', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should return false on first call', () => {
    expect(score._isThrottled('test-key', 100)).toBe(false);
  });

  it('should return true on subsequent calls within the throttle period', () => {
    score._isThrottled('test-key', 100);
    expect(score._isThrottled('test-key', 100)).toBe(true);
  });

  it('should return false again after the throttle period', () => {
    score._isThrottled('test-key', 100);
    vi.advanceTimersByTime(101);
    expect(score._isThrottled('test-key', 100)).toBe(false);
  });

  it('should track different keys independently', () => {
    score._isThrottled('key-a', 100);
    expect(score._isThrottled('key-b', 100)).toBe(false);
    expect(score._isThrottled('key-a', 100)).toBe(true);
  });
});

// ============================================================
// _getQpmAtTime()
// ============================================================
describe('_getQpmAtTime()', () => {
  let score;

  beforeAll(async () => {
    document.body.innerHTML = '<div id="score-container"></div>';
    ChScore.prototype._drawScore = function() {};
    score = new ChScore('#score-container');
    await score.load('musicxml', { scoreContent: sampleMusicXml });
  });

  afterAll(() => { ChScore.prototype._drawScore = origDrawScore; });

  it('should return QPM from tempo array when time is found', () => {
    const tempos = [{ time: 0, qpm: 120 }, { time: 5, qpm: 100 }];
    const qpm = score._getQpmAtTime(3, tempos);
    expect(qpm).toBe(120);
  });

  it('should return QPM from the latest matching tempo', () => {
    const tempos = [{ time: 0, qpm: 120 }, { time: 5, qpm: 100 }];
    const qpm = score._getQpmAtTime(7, tempos);
    expect(qpm).toBe(100);
  });

  it('should fall back to MEI tempo element when binary find returns null', () => {
    const tempos = [{ time: 5, qpm: 100 }];
    const qpm = score._getQpmAtTime(0, tempos);
    expect(qpm).toBeGreaterThan(0);
  });
});


// ============================================================
// _normalizeChordSets
// ============================================================
describe('_normalizeChordSets()', () => {
  it('should create a default chord set from <harm> elements in MEI (integration)', async () => {
    const score = new ChScore('#score-container');
    ChScore.prototype._drawScore = function() {};

    await score.load('musicxml', {
      scoreContent: sampleMusicXml,
      chordSets: [{
        chordSetId: 'user-chords',
        name: 'User Chords',
        svgSymbolsUrl: null,
        chordInfoList: [],
        chordPositionRefs: {
          0: { prefix: null, text: 'Ab', svgSymbolId: null },
        },
      }],
    });
    ChScore.prototype._drawScore = origDrawScore;

    expect(score._scoreData.chordSetsById).toBeDefined();
    expect(score._scoreData.chordSetsById['user-chords']).toBeDefined();
  });

  it('should populate chordSetsById lookup (integration)', async () => {
    const score = new ChScore('#score-container');
    ChScore.prototype._drawScore = function() {};
    await score.load('musicxml', {
      scoreContent: sampleMusicXml,
      chordSets: [{
        chordSetId: 'test-normalize',
        name: 'Test',
        svgSymbolsUrl: null,
        chordInfoList: [],
        chordPositionRefs: {},
      }],
    });
    ChScore.prototype._drawScore = origDrawScore;

    expect(score._scoreData.chordSetsById['test-normalize']).toBeDefined();
  });

  // ── Unit tests (lightweight MEI snippets) ──
  const parser = new DOMParser();

  function buildMEI(harms) {
    let xml = '<mei xmlns="http://www.music-encoding.org/ns/mei"><music><body><mdiv><score><section>';
    for (const harm of harms) {
      const subMeasureId = harm.subMeasureId || 'measure-1';
      xml += `<measure xml:id="${subMeasureId}">`;
      const cpAttr = harm.cp != null ? ` ch-chord-position="${harm.cp}"` : '';
      const tstamp = harm.tstamp != null ? ` tstamp="${harm.tstamp}"` : '';
      xml += `<harm${cpAttr}${tstamp}>${harm.text}</harm>`;
      xml += '</measure>';
    }
    if (harms.length === 0) {
      xml += '<measure xml:id="m1"><note/></measure>';
    }
    xml += '</section></score></mdiv></body></music></mei>';
    return parser.parseFromString(xml, 'text/xml');
  }

  function callNormalize(meiParsed, chordSets = []) {
    const scoreData = { meiParsed, chordSets: [...chordSets], chordSetsById: {} };
    // Prototype-backed rather than a bare object, so the method can reach its siblings
    // (_chordSymbolMarkup and the chord symbol patterns) the way it does on a real score.
    const stub = Object.create(ChScore.prototype);
    stub._scoreData = scoreData;
    ChScore.prototype._normalizeChordSets.call(stub);
    return scoreData;
  }

  // ── No <harm> elements ──
  it('should not add default chord set when no <harm> elements exist', () => {
    const sd = callNormalize(buildMEI([]));
    expect(sd.chordSets.length).toBe(0);
    expect(Object.keys(sd.chordSetsById).length).toBe(0);
  });

  it('should still build chordSetsById from user chord sets when no <harm> elements exist', () => {
    const userSet = { chordSetId: 'user', name: 'User', chordPositionRefs: {}, svgSymbolsUrl: null, chordInfoList: [] };
    const sd = callNormalize(buildMEI([]), [userSet]);
    expect(sd.chordSets.length).toBe(1);
    expect(sd.chordSetsById['user']).toBe(userSet);
  });

  // ── Default chord set from <harm> ──
  it('should create a default chord set with id "default" from <harm> elements', () => {
    const sd = callNormalize(buildMEI([{ text: 'C', cp: 0, tstamp: '1' }]));
    expect(sd.chordSets.length).toBe(1);
    expect(sd.chordSets[0].chordSetId).toBe('default');
    expect(sd.chordSets[0].name).toBe('Default');
    expect(sd.chordSetsById['default']).toBeDefined();
  });

  it('default chord set should have null svgSymbolsUrl', () => {
    const sd = callNormalize(buildMEI([{ text: 'C', cp: 0, tstamp: '1' }]));
    expect(sd.chordSets[0].svgSymbolsUrl).toBeNull();
  });

  // ── chordInfoList ──
  it('should populate chordInfoList with one entry per <harm> element', () => {
    const sd = callNormalize(buildMEI([
      { text: 'C', cp: 0, tstamp: '1', subMeasureId: 'm1' },
      { text: 'G', cp: 1, tstamp: '3', subMeasureId: 'm1' },
    ]));
    expect(sd.chordSets[0].chordInfoList.length).toBe(2);
  });

  it('chordInfo should have correct text, prefix null, svgSymbolId null', () => {
    const sd = callNormalize(buildMEI([{ text: 'Am', cp: 0, tstamp: '1' }]));
    const info = sd.chordSets[0].chordInfoList[0];
    expect(info.text).toBe('Am');
    expect(info.prefix).toBeNull();
    expect(info.svgSymbolId).toBeNull();
  });

  it('chordInfo should include subMeasureId from closest <measure>', () => {
    const sd = callNormalize(buildMEI([{ text: 'D', cp: 0, tstamp: '1', subMeasureId: 'meas-42' }]));
    expect(sd.chordSets[0].chordInfoList[0].subMeasureId).toBe('meas-42');
  });

  it('chordInfo should include tstamp attribute', () => {
    const sd = callNormalize(buildMEI([{ text: 'F', cp: 0, tstamp: '2.5' }]));
    expect(sd.chordSets[0].chordInfoList[0].tstamp).toBe('2.5');
  });

  // ── Symbol replacement ──
  it('should replace ♭ with b in chord text', () => {
    const sd = callNormalize(buildMEI([{ text: 'B♭', cp: 0, tstamp: '1' }]));
    expect(sd.chordSets[0].chordInfoList[0].text).toBe('Bb');
  });

  it('should replace ♯ with # in chord text', () => {
    const sd = callNormalize(buildMEI([{ text: 'F♯', cp: 0, tstamp: '1' }]));
    expect(sd.chordSets[0].chordInfoList[0].text).toBe('F#');
  });

  it('should trim whitespace from chord text', () => {
    const sd = callNormalize(buildMEI([{ text: '  G  ', cp: 0, tstamp: '1' }]));
    expect(sd.chordSets[0].chordInfoList[0].text).toBe('G');
  });

  // ── chordPositionRefs ──
  it('should map ch-chord-position to chordInfo in chordPositionRefs', () => {
    const sd = callNormalize(buildMEI([
      { text: 'C', cp: 0, tstamp: '1' },
      { text: 'G', cp: 4, tstamp: '1' },
    ]));
    const refs = sd.chordSets[0].chordPositionRefs;
    expect(refs[0]).toBeDefined();
    expect(refs[0].text).toBe('C');
    expect(refs[4]).toBeDefined();
    expect(refs[4].text).toBe('G');
  });

  it('should not add to chordPositionRefs when ch-chord-position is absent', () => {
    const sd = callNormalize(buildMEI([{ text: 'Em', tstamp: '1' }]));
    expect(Object.keys(sd.chordSets[0].chordPositionRefs).length).toBe(0);
    // But chordInfoList should still have the entry
    expect(sd.chordSets[0].chordInfoList.length).toBe(1);
  });

  // ── Prepend (unshift) ──
  it('should prepend default chord set before user chord sets', () => {
    const userSet = { chordSetId: 'user', name: 'User', chordPositionRefs: {}, svgSymbolsUrl: null, chordInfoList: [] };
    const sd = callNormalize(buildMEI([{ text: 'A', cp: 0, tstamp: '1' }]), [userSet]);
    expect(sd.chordSets.length).toBe(2);
    expect(sd.chordSets[0].chordSetId).toBe('default');
    expect(sd.chordSets[1].chordSetId).toBe('user');
  });

  // ── chordSetsById ──
  it('should index all chord sets (default + user) in chordSetsById', () => {
    const userSet = { chordSetId: 'my-set', name: 'My', chordPositionRefs: {}, svgSymbolsUrl: null, chordInfoList: [] };
    const sd = callNormalize(buildMEI([{ text: 'Dm', cp: 0, tstamp: '1' }]), [userSet]);
    expect(sd.chordSetsById['default']).toBe(sd.chordSets[0]);
    expect(sd.chordSetsById['my-set']).toBe(sd.chordSets[1]);
  });

  it('should handle multiple user chord sets in chordSetsById', () => {
    const set1 = { chordSetId: 'a', name: 'A', chordPositionRefs: {}, svgSymbolsUrl: null, chordInfoList: [] };
    const set2 = { chordSetId: 'b', name: 'B', chordPositionRefs: {}, svgSymbolsUrl: null, chordInfoList: [] };
    const sd = callNormalize(buildMEI([]), [set1, set2]);
    expect(Object.keys(sd.chordSetsById).length).toBe(2);
    expect(sd.chordSetsById['a']).toBe(set1);
    expect(sd.chordSetsById['b']).toBe(set2);
  });
});


// ============================================================
// _markSingleLineChordPositions
// ============================================================
describe('_markSingleLineChordPositions()', () => {
  it('should mark chord positions as single line when only one lyric line exists (integration)', async () => {
    const score = new ChScore('#score-container');
    ChScore.prototype._drawScore = function() {};
    await score.load('musicxml', { scoreContent: sampleMusicXml2 });
    ChScore.prototype._drawScore = origDrawScore;

    let hasSingleLine = false;
    for (const cpInfo of score._scoreData.chordPositions) {
      if (cpInfo.isSingleLine === true) {
        hasSingleLine = true;
        break;
      }
    }
    expect(score._scoreData.chordPositions.length).toBeGreaterThan(0);
    expect(hasSingleLine).toBe(true);
  });

  // ── Unit tests (lightweight MEI snippets) ──
  const parser = new DOMParser();

  /**
   * Build a minimal MEI with melody notes at specific chord positions.
   * @param {Array} notes - [{cp, lyricLines:[{staff, line},...]}]
   *   Each note becomes <note ch-melody="" ch-chord-position="cp"> with verse children.
   *   Omit lyricLines (or pass []) for a melody note without lyrics.
   */
  function buildMEI(notes) {
    let xml = '<mei><music><body><mdiv><score><section><measure><staff n="1"><layer>';
    for (const note of notes) {
      xml += `<note ch-melody="" ch-chord-position="${note.cp}">`;
      if (note.lyricLines) {
        for (const ll of note.lyricLines) {
          xml += `<verse n="${ll.line}" ch-lyric-line-id="${ll.staff}.${ll.line}"><syl>la</syl></verse>`;
        }
      }
      xml += '</note>';
    }
    xml += '</layer></staff></measure></section></score></mdiv></body></music></mei>';
    return parser.parseFromString(xml, 'text/xml');
  }

  /** Create an array of chordPosition objects with isSingleLine: null. */
  function makeCPs(count) {
    return Array.from({ length: count }, (_, i) => ({ chordPosition: i, isSingleLine: null }));
  }

  /** Call _markSingleLineChordPositions with a mock _scoreData context. */
  function callMark(meiParsed, chordPositions, lyricCpRanges, maxAllowedGap) {
    // Inherit the prototype: the function leans on _walkSungChordPositions, not just _scoreData
    const context = Object.assign(Object.create(ChScore.prototype),
      { _scoreData: { meiParsed, chordPositions } });
    const args = [lyricCpRanges, context._melodyLyricElementIndex()];
    if (maxAllowedGap != null) args.push(maxAllowedGap);
    return ChScore.prototype._markSingleLineChordPositions.apply(context, args);
  }

  /** Shorthand: melody notes on staff 1 with N lyric lines. */
  function s1Notes(cpCount, linesPerCp) {
    return Array.from({ length: cpCount }, (_, i) => ({
      cp: i,
      lyricLines: linesPerCp(i),
    }));
  }

  // ── All multi-line: no single-line positions ──
  it('should not mark any CP when all positions have multiple lyric lines', () => {
    // CPs 0-4, each with lines 1 and 2 on staff 1
    const notes = s1Notes(5, () => [{ staff: 1, line: 1 }, { staff: 1, line: 2 }]);
    const cps = makeCPs(5);
    const result = callMark(buildMEI(notes), cps, [{ start: 0, end: 5 }]);
    expect(cps.every(cp => cp.isSingleLine === null)).toBe(true);
    expect(result['1']).toEqual([]);
  });

  // ── Basic single-line detection ──
  it('should mark CPs where only one lyric line exists (range > default gap)', () => {
    // CP 0: multi-line, CPs 1-5: single-line (5 positions > gap 3)
    const notes = [
      { cp: 0, lyricLines: [{ staff: 1, line: 1 }, { staff: 1, line: 2 }] },
      ...Array.from({ length: 5 }, (_, i) => ({
        cp: i + 1, lyricLines: [{ staff: 1, line: 1 }],
      })),
    ];
    const cps = makeCPs(6);
    callMark(buildMEI(notes), cps, [{ start: 0, end: 6 }]);
    expect(cps[0].isSingleLine).toBeNull();
    for (let i = 1; i <= 5; i++) {
      expect(cps[i].isSingleLine).toBe(true);
    }
  });

  // ── Gap threshold boundary ──
  it('should NOT mark when single-line range length equals maxAllowedGap', () => {
    // CP 0: multi-line, CPs 1-3: single-line (3 = default gap → filtered)
    const notes = [
      { cp: 0, lyricLines: [{ staff: 1, line: 1 }, { staff: 1, line: 2 }] },
      ...Array.from({ length: 3 }, (_, i) => ({
        cp: i + 1, lyricLines: [{ staff: 1, line: 1 }],
      })),
    ];
    const cps = makeCPs(4);
    callMark(buildMEI(notes), cps, [{ start: 0, end: 4 }]);
    expect(cps.every(cp => cp.isSingleLine === null)).toBe(true);
  });

  it('should mark when single-line range length is maxAllowedGap + 1', () => {
    // CP 0: multi-line, CPs 1-4: single-line (4 > gap 3 → kept)
    const notes = [
      { cp: 0, lyricLines: [{ staff: 1, line: 1 }, { staff: 1, line: 2 }] },
      ...Array.from({ length: 4 }, (_, i) => ({
        cp: i + 1, lyricLines: [{ staff: 1, line: 1 }],
      })),
    ];
    const cps = makeCPs(5);
    callMark(buildMEI(notes), cps, [{ start: 0, end: 5 }]);
    for (let i = 1; i <= 4; i++) {
      expect(cps[i].isSingleLine).toBe(true);
    }
  });

  it('should respect custom maxAllowedGap parameter', () => {
    // CP 0: multi-line, CPs 1-5: single-line, maxAllowedGap=5 → length 5 = gap → filtered
    const notes = [
      { cp: 0, lyricLines: [{ staff: 1, line: 1 }, { staff: 1, line: 2 }] },
      ...Array.from({ length: 5 }, (_, i) => ({
        cp: i + 1, lyricLines: [{ staff: 1, line: 1 }],
      })),
    ];
    const cps = makeCPs(6);
    callMark(buildMEI(notes), cps, [{ start: 0, end: 6 }], 5);
    expect(cps.every(cp => cp.isSingleLine === null)).toBe(true);
  });

  // ── Gap expansion forward ──
  it('should expand range forward into no-lyric ECPs at the end', () => {
    // CP 0: multi-line, CPs 1-5: single-line, CP 6: no lyrics (in range but no MEI note)
    const notes = [
      { cp: 0, lyricLines: [{ staff: 1, line: 1 }, { staff: 1, line: 2 }] },
      ...Array.from({ length: 5 }, (_, i) => ({
        cp: i + 1, lyricLines: [{ staff: 1, line: 1 }],
      })),
      // CP 6 intentionally omitted → no-lyric ECP
    ];
    const cps = makeCPs(7);
    callMark(buildMEI(notes), cps, [{ start: 0, end: 7 }]);
    // CPs 1-5 from single-line range + CP 6 from forward expansion
    for (let i = 1; i <= 6; i++) {
      expect(cps[i].isSingleLine).toBe(true);
    }
  });

  // ── Gap expansion backward (firstLyricEcp) ──
  it('should expand range backward into no-lyric ECPs when range starts at firstLyricEcp', () => {
    // CP 0: no lyrics (in range), CPs 1-5: single-line (firstLyricEcp = ECP 1)
    const notes = Array.from({ length: 5 }, (_, i) => ({
      cp: i + 1, lyricLines: [{ staff: 1, line: 1 }],
    }));
    const cps = makeCPs(6);
    callMark(buildMEI(notes), cps, [{ start: 0, end: 6 }]);
    // CP 0 included via backward expansion, CPs 1-5 from single-line range
    for (let i = 0; i <= 5; i++) {
      expect(cps[i].isSingleLine).toBe(true);
    }
  });

  it('should NOT expand backward when range does not start at firstLyricEcp', () => {
    // CP 0: multi-line, CP 5: no lyrics, CPs 6-10: single-line (5 > gap 3)
    const notes = [
      { cp: 0, lyricLines: [{ staff: 1, line: 1 }, { staff: 1, line: 2 }] },
      // CP 5: no lyrics
      ...Array.from({ length: 5 }, (_, i) => ({
        cp: i + 6, lyricLines: [{ staff: 1, line: 1 }],
      })),
    ];
    const cps = makeCPs(11);
    callMark(buildMEI(notes), cps, [{ start: 0, end: 11 }]);
    // firstLyricEcp = 0 (CP 0 has lyrics). Single-line range starts at ECP 6 ≠ firstLyricEcp.
    // CP 5 should NOT be included (no backward expansion for non-first ranges)
    expect(cps[5].isSingleLine).toBeNull();
    // But forward expansion at end still occurs (no ECP 11 to expand into here)
    for (let i = 6; i <= 10; i++) {
      expect(cps[i].isSingleLine).toBe(true);
    }
  });

  // ── Non-contiguous lyricChordPositionRanges ──
  it('should handle non-contiguous lyricChordPositionRanges via ECP mapping', () => {
    // Range 1: CPs 0-4, Range 2: CPs 10-14  →  ECPs 0-4 and 5-9
    // CP 0: multi, CPs 1-4 single, CP 10: multi, CPs 11-14 single
    const notes = [
      { cp: 0, lyricLines: [{ staff: 1, line: 1 }, { staff: 1, line: 2 }] },
      ...Array.from({ length: 4 }, (_, i) => ({ cp: i + 1, lyricLines: [{ staff: 1, line: 1 }] })),
      { cp: 10, lyricLines: [{ staff: 1, line: 1 }, { staff: 1, line: 2 }] },
      ...Array.from({ length: 4 }, (_, i) => ({ cp: i + 11, lyricLines: [{ staff: 1, line: 1 }] })),
    ];
    const cps = makeCPs(15);
    callMark(buildMEI(notes), cps, [{ start: 0, end: 5 }, { start: 10, end: 15 }]);
    // Both ranges have 4 single-line ECPs (> gap 3)
    for (const cp of [1, 2, 3, 4]) expect(cps[cp].isSingleLine).toBe(true);
    for (const cp of [11, 12, 13, 14]) expect(cps[cp].isSingleLine).toBe(true);
    // CPs not in any range should be untouched
    expect(cps[0].isSingleLine).toBeNull();
    expect(cps[10].isSingleLine).toBeNull();
    for (let i = 5; i <= 9; i++) expect(cps[i].isSingleLine).toBeNull();
  });

  // ── Multi-staff ──
  it('should process staves independently', () => {
    // Staff 1: CP 0 multi, CPs 1-4 single → marked
    // Staff 2: CPs 0-4 all multi → not marked
    const notes = [
      { cp: 0, lyricLines: [{ staff: 1, line: 1 }, { staff: 1, line: 2 }, { staff: 2, line: 1 }, { staff: 2, line: 2 }] },
      ...Array.from({ length: 4 }, (_, i) => ({
        cp: i + 1,
        lyricLines: [{ staff: 1, line: 1 }, { staff: 2, line: 1 }, { staff: 2, line: 2 }],
      })),
    ];
    const cps = makeCPs(5);
    const result = callMark(buildMEI(notes), cps, [{ start: 0, end: 5 }]);
    expect(result).toHaveProperty('1');
    expect(result).toHaveProperty('2');
    expect(result['1'].length).toBe(1); // one single-line range for staff 1
    expect(result['2']).toEqual([]);     // no single-line range for staff 2
  });

  // ── Return structure ──
  it('returned ranges should have start, end, and lineNumbers properties', () => {
    const notes = [
      { cp: 0, lyricLines: [{ staff: 1, line: 1 }, { staff: 1, line: 2 }] },
      ...Array.from({ length: 5 }, (_, i) => ({
        cp: i + 1, lyricLines: [{ staff: 1, line: 1 }],
      })),
    ];
    const cps = makeCPs(6);
    const result = callMark(buildMEI(notes), cps, [{ start: 0, end: 6 }]);
    const range = result['1'][0];
    expect(range).toHaveProperty('start');
    expect(range).toHaveProperty('end');
    expect(range).toHaveProperty('lineNumbers');
    expect(typeof range.start).toBe('number');
    expect(typeof range.end).toBe('number');
    expect(range.lineNumbers).toBeInstanceOf(Set);
    expect(range.start).toBe(1);
    expect(range.end).toBe(6);
  });

  // ── No lyrics at all ──
  it('should return empty object when MEI has no lyrics', () => {
    const mei = parser.parseFromString(
      '<mei><music><body><mdiv><score><section><measure><staff n="1"><layer>' +
      '<note ch-melody="" ch-chord-position="0"/>' +
      '</layer></staff></measure></section></score></mdiv></body></music></mei>',
      'text/xml',
    );
    const cps = makeCPs(5);
    const result = callMark(mei, cps, [{ start: 0, end: 5 }]);
    expect(Object.keys(result).length).toBe(0);
    expect(cps.every(cp => cp.isSingleLine === null)).toBe(true);
  });

  // ── Multiple single-line ranges in one staff ──
  it('should detect multiple separate single-line ranges', () => {
    // multi(0), single(1-5), multi(6), single(7-11)
    const notes = [
      { cp: 0, lyricLines: [{ staff: 1, line: 1 }, { staff: 1, line: 2 }] },
      ...Array.from({ length: 5 }, (_, i) => ({ cp: i + 1, lyricLines: [{ staff: 1, line: 1 }] })),
      { cp: 6, lyricLines: [{ staff: 1, line: 1 }, { staff: 1, line: 2 }] },
      ...Array.from({ length: 5 }, (_, i) => ({ cp: i + 7, lyricLines: [{ staff: 1, line: 1 }] })),
    ];
    const cps = makeCPs(12);
    const result = callMark(buildMEI(notes), cps, [{ start: 0, end: 12 }]);
    expect(result['1'].length).toBe(2);
    expect(result['1'][0]).toMatchObject({ start: 1, end: 6 });
    expect(result['1'][1]).toMatchObject({ start: 7, end: 12 });
  });
});


// ============================================================
// Verses printed below the music
// ============================================================
describe('Verses printed below the music', { timeout: 30000 }, () => {
  let score;

  // A one-measure score sung once, with three further verses printed underneath as
  // <credit> text — verse 1 is the one already sung, so only 5 and 6 are recovered.
  const printedVersesMusicXml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <credit page="1"><credit-words valign="bottom">1. Do Re Mi</credit-words></credit>
  <credit page="1"><credit-words valign="bottom">5. Prayer is the soul\u2019s sincere desire,
Uttered or unexpressed.</credit-words></credit>
  <credit page="1"><credit-words valign="bottom">6. The saints, in prayer, appear as one,
In word and deed and mind.</credit-words></credit>
  <part-list><score-part id="P1"><part-name>Voice</part-name></score-part></part-list>
  <part id="P1"><measure number="1">
    <attributes><divisions>1</divisions><key><fifths>0</fifths></key>
      <time><beats>3</beats><beat-type>4</beat-type></time>
      <clef><sign>G</sign><line>2</line></clef></attributes>
    <note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type>
      <lyric number="1"><syllabic>single</syllabic><text>Do</text></lyric></note>
    <note><pitch><step>D</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type>
      <lyric number="1"><syllabic>single</syllabic><text>Re</text></lyric></note>
    <note><pitch><step>E</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type>
      <lyric number="1"><syllabic>single</syllabic><text>Mi</text></lyric></note>
  </measure></part>
</score-partwise>`;

  beforeAll(async () => {
    document.body.innerHTML = '<div id="score-container"></div>';
    ChScore.prototype._drawScore = function() {};
    score = new ChScore('#score-container');
    await score.load('musicxml', { scoreContent: printedVersesMusicXml });
  });

  afterAll(() => { ChScore.prototype._drawScore = origDrawScore; });

  it('should recover printed verses that are not sung from the staff', () => {
    const below = score._scoreData.sections.filter(section => section.placement === 'below');
    // Verse 1 is sung from the staff, so it is not recovered a second time
    expect(below.map(section => String(section.marker))).toEqual(['5', '6']);

    for (const section of below) {
      expect(section.type).toBe('verse');
      // Printed verses keep their line breaks, and the number is split off the text
      expect(section.lyricsAnnotated).toContain('\n');
      expect(section.lyricsAnnotated[0]).not.toMatch(/\d/);
      // Nothing sings them, so they hold no chord positions
      expect(section.chordPositionRanges).toEqual([]);
    }
  });

  it('should place printed verses after the ones sung from the staff', () => {
    const placements = score._scoreData.sections
      .filter(section => section.lyricsText)
      .map(section => section.placement);
    expect(placements).toEqual(['inline', 'below', 'below']);
  });

  // A block that prints stanzas the staff already sings is the page showing the singers
  // their words again, not a stanza of its own -- even where it prints several of them
  // together, and not in the order they are sung. "Gethsémané" in French closes with a block
  // holding its first chorus and its last, which matched no single section and arrived below
  // the music as a fourth verse, dragging a copy of the chorus after it.
  it('should add nothing for a block reprinting stanzas the staff sings', async () => {
    const twoVerses = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <credit page="1"><credit-words valign="bottom">1. Do Re Mi
Fa Sol La</credit-words></credit>
  <credit page="1"><credit-words valign="bottom">Fa Sol La
Do Re Mi</credit-words></credit>
  <part-list><score-part id="P1"><part-name>Voice</part-name></score-part></part-list>
  <part id="P1"><measure number="1">
    <attributes><divisions>1</divisions><key><fifths>0</fifths></key>
      <time><beats>3</beats><beat-type>4</beat-type></time>
      <clef><sign>G</sign><line>2</line></clef></attributes>
    <note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type>
      <lyric number="1"><syllabic>single</syllabic><text>Do</text></lyric>
      <lyric number="2"><syllabic>single</syllabic><text>Fa</text></lyric></note>
    <note><pitch><step>D</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type>
      <lyric number="1"><syllabic>single</syllabic><text>Re</text></lyric>
      <lyric number="2"><syllabic>single</syllabic><text>Sol</text></lyric></note>
    <note><pitch><step>E</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type>
      <lyric number="1"><syllabic>single</syllabic><text>Mi</text></lyric>
      <lyric number="2"><syllabic>single</syllabic><text>La</text></lyric></note>
  </measure></part>
</score-partwise>`;
    const reprinted = new ChScore('#score-container');
    ChScore.prototype._drawScore = function() {};
    await reprinted.load('musicxml', { scoreContent: twoVerses });

    const sung = reprinted._scoreData.sections.filter(section => section.lyricsText);
    expect(sung.map(section => section.lyricsText)).toEqual(['Do Re Mi', 'Fa Sol La']);
    expect(reprinted._scoreData.sections.filter(section => section.placement === 'below'))
      .toEqual([]);
    reprinted.removeScore();
  });

  it('should add nothing for a score with no printed verses', async () => {
    const plain = new ChScore('#score-container');
    ChScore.prototype._drawScore = function() {};
    await plain.load('musicxml', {
      scoreContent: printedVersesMusicXml.replace(/<credit[\s\S]*?<\/credit>/g, ''),
    });

    expect(plain._scoreData.sections.filter(section => section.placement === 'below')).toEqual([]);
    plain.removeScore();
  });
});


// ============================================================
// _optimizeMusicXml — intro brackets
// ============================================================
describe('_optimizeMusicXml() — intro brackets', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  const note = (x) => `<note default-x="${x}"><pitch><step>C</step><octave>4</octave></pitch></note>`;
  const bracket = (x) => `<direction><direction-type><words default-x="${x}">\u231C</words></direction-type></direction>`;

  /** A one-measure score from the parts given, in the order given. */
  const scoreXml = (...parts) =>
    `<score-partwise><part id="P1"><measure number="1">${parts.join('')}</measure></part></score-partwise>`;

  /** What the measure holds, in document order: 'note:X' or 'bracket'. */
  function layout(musicXml) {
    const measure = new DOMParser().parseFromString(musicXml, 'text/xml').querySelector('measure');
    return [...measure.children].map(child =>
      child.nodeName === 'note' ? `note:${child.getAttribute('default-x')}` : 'bracket');
  }

  it('should return a score with no brackets untouched, without parsing it', () => {
    const musicXml = scoreXml(note(10), note(50));
    // The same string back, not a re-serialized copy
    expect(score._optimizeMusicXml(musicXml)).toBe(musicXml);
    expect(score._optimizeMusicXml('<score-partwise/>')).toBe('<score-partwise/>');
  });

  it('should leave a bracket already in its printed position', () => {
    const musicXml = scoreXml(note(10), bracket(30), note(50));
    expect(score._optimizeMusicXml(musicXml)).toBe(musicXml);
  });

  it('should move a bracket back past notes printed to the right of it', () => {
    // Engraved after the note at x=50, but printed at x=30 — so it belongs before it
    const musicXml = scoreXml(note(10), note(50), bracket(30), note(70));
    expect(layout(score._optimizeMusicXml(musicXml)))
      .toEqual(['note:10', 'bracket', 'note:50', 'note:70']);
  });

  it('should move a bracket forward past notes printed to the left of it', () => {
    const musicXml = scoreXml(note(10), bracket(90), note(50), note(70));
    expect(layout(score._optimizeMusicXml(musicXml)))
      .toEqual(['note:10', 'note:50', 'note:70', 'bracket']);
  });

  it('should leave a bracket that carries no printed position', () => {
    const musicXml = scoreXml(note(10), note(50), '<direction><direction-type><words>\u231C</words></direction-type></direction>');
    expect(score._optimizeMusicXml(musicXml)).toBe(musicXml);
  });
});


// ============================================================
// _optimizeMusicXml — a hyphen typed into the lyrics
// ============================================================
describe('_optimizeMusicXml() — typed hyphens', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  const scoreXml = (lyric) => '<score-partwise><part id="P1"><measure number="1">'
    + `<note><pitch><step>C</step><octave>4</octave></pitch>${lyric}</note>`
    + '</measure></part></score-partwise>';

  /** Each syllable the lyric holds, as `syllabic:text`. */
  const syllables = (musicXml) => {
    const lyric = new DOMParser().parseFromString(musicXml, 'text/xml').querySelector('lyric');
    return Array.from(lyric.querySelectorAll('text')).map(text => {
      const syllabic = text.previousElementSibling?.nodeName === 'syllabic'
        ? text.previousElementSibling.textContent : null;
      return `${syllabic}:${text.textContent}`;
    });
  };

  it('should read a hyphen hung on elided empty syllables as the word continuing', () => {
    // "Gethsemane": the second ending prints "a‑" so the reader can see the word carries on,
    // and the engraver typed the hyphen in rather than letting <syllabic> say it
    const musicXml = scoreXml('<lyric number="2"><syllabic>end</syllabic><text>a</text>'
      + '<elision> </elision><syllabic>single</syllabic><text/>'
      + '<elision> </elision><syllabic>single</syllabic><text>\u2011</text></lyric>');
    expect(syllables(score._optimizeMusicXml(musicXml))).toEqual(['middle:a']);
  });

  it('should open a word where the hyphen was hung on a whole one', () => {
    const musicXml = scoreXml('<lyric number="1"><syllabic>single</syllabic><text>Geth</text>'
      + '<elision> </elision><syllabic>single</syllabic><text>-</text></lyric>');
    expect(syllables(score._optimizeMusicXml(musicXml))).toEqual(['begin:Geth']);
  });

  it('should read a hyphen typed onto the syllable itself', () => {
    const musicXml = scoreXml('<lyric number="1"><syllabic>end</syllabic><text>a\u2011</text></lyric>');
    expect(syllables(score._optimizeMusicXml(musicXml))).toEqual(['middle:a']);
  });

  it('should leave a syllable that already says the word continues', () => {
    const musicXml = scoreXml('<lyric number="1"><syllabic>middle</syllabic><text>sem</text></lyric>');
    expect(score._optimizeMusicXml(musicXml)).toBe(musicXml);
  });

  it('should leave a hyphen inside a word the score really prints that way', () => {
    // A hyphen the words own -- "self-control" sung on one note -- is not a continuation mark
    const musicXml = scoreXml('<lyric number="1"><syllabic>single</syllabic><text>self-control</text></lyric>');
    expect(score._optimizeMusicXml(musicXml)).toBe(musicXml);
  });
});


// ============================================================
// Every voice sung at a chord position
// ============================================================
describe('_everyVoiceByChordPosition()', () => {
  let score;
  const parser = new DOMParser();

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  // Two notes the tune sings and two the part under it answers on, which is how a chorus
  // whose parts echo it is engraved ("It Is Well with My Soul" in French)
  const mei = parser.parseFromString(`<music><body><mdiv><score><section><measure>
    <staff n="1"><layer>
      <note ch-chord-position="0" ch-melody="true"><verse ch-lyric-line-id="1.1"><syl>Et</syl></verse></note>
      <note ch-chord-position="1" ch-melody="true"><verse ch-lyric-line-id="1.1"><syl>mon</syl></verse></note>
      <note ch-chord-position="2" ch-melody="true"/>
      <note ch-chord-position="3" ch-melody="true"/>
    </layer></staff>
    <staff n="2"><layer>
      <note ch-chord-position="2"><verse ch-lyric-line-id="1.2"><syl>est</syl></verse></note>
      <note ch-chord-position="3"><verse ch-lyric-line-id="1.2"><syl>en</syl><syl>paix</syl></verse></note>
    </layer></staff>
  </measure></section></score></mdiv></body></music>`, 'text/xml');

  it('should report the tune and the parts under it, apart', () => {
    score._scoreData = { meiParsed: mei };
    const melody = { lyricElements: Array.from(mei.querySelectorAll('note[ch-melody] verse')) };
    const byChordPosition = score._everyVoiceByChordPosition(melody);

    expect([...byChordPosition.keys()]).toEqual([0, 1, 2, 3]);
    expect(byChordPosition.get(0)).toEqual([{ lyricLineId: '1.1', isMelody: true, text: 'Et' }]);
    // The part's own words, which no reading of the tune alone would find
    expect(byChordPosition.get(2)).toEqual([{ lyricLineId: '1.2', isMelody: false, text: 'est' }]);
    // A verse's syllables join into the one piece of text sung there
    expect(byChordPosition.get(3)[0].text).toBe('enpaix');
  });
});


// ============================================================
// _optimizeMusicXml — a mark given a lyric element of its own
// ============================================================
describe('_optimizeMusicXml() — a mark on its own lyric element', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  const scoreXml = (...lyrics) => '<score-partwise><part id="P1"><measure number="1">'
    + `<note><pitch><step>C</step><octave>4</octave></pitch>${lyrics.join('')}</note>`
    + '</measure></part></score-partwise>';
  const lyric = (text, number = '1') =>
    `<lyric number="${number}"><syllabic>single</syllabic><text>${text}</text></lyric>`;

  /** Each lyric element's text after the repair. */
  const syllables = (musicXml) =>
    Array.from(new DOMParser().parseFromString(musicXml, 'text/xml').querySelectorAll('lyric'))
      .map(element => Array.from(element.querySelectorAll('text'))
        .map(text => text.textContent).join(''));

  it('should join a mark to the syllable it was hung beside', () => {
    // French sets a space before "!", and the engraver hangs the mark on the note as a second
    // lyric of the same number -- only one of which survives into the reading, so
    // "Oh ! que nous serons bénis" came out "Oh ! nous serons bénis"
    const musicXml = scoreXml(lyric('!'), lyric('que'));
    expect(syllables(score._optimizeMusicXml(musicXml))).toEqual(['! que']);
  });

  it('should join a mark that follows its syllable', () => {
    const musicXml = scoreXml(lyric('\u0422\u0432\u043e\u0439'), lyric('\u2013'));
    expect(syllables(score._optimizeMusicXml(musicXml))).toEqual(['\u0422\u0432\u043e\u0439 \u2013']);
  });

  it('should join every mark around one syllable, in the order they are written', () => {
    const musicXml = scoreXml(lyric('\u00ab'), lyric('mot'), lyric('\u00bb'));
    expect(syllables(score._optimizeMusicXml(musicXml))).toEqual(['\u00ab mot \u00bb']);
  });

  it('should leave two real syllables alone', () => {
    // A word engraved twice, or two voices squeezed onto one lyric line: which to keep is a
    // different question from where a mark belongs
    const musicXml = scoreXml(lyric('Ven'), lyric('3.Ven'));
    expect(score._optimizeMusicXml(musicXml)).toBe(musicXml);
  });

  it('should leave a mark that is the only thing on the note', () => {
    const musicXml = scoreXml(lyric('\u2014'));
    expect(score._optimizeMusicXml(musicXml)).toBe(musicXml);
  });

  it('should leave lyrics of different numbers alone', () => {
    const musicXml = scoreXml(lyric('!', '1'), lyric('que', '2'));
    expect(score._optimizeMusicXml(musicXml)).toBe(musicXml);
  });
});


// ============================================================
// Elisions that print a space, not a breve
// ============================================================
describe('elisions that print a space', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  const scoreXml = (...lyrics) => '<score-partwise><part id="P1"><measure number="1">'
    + lyrics.map(lyric =>
      `<note><pitch><step>C</step><octave>4</octave></pitch>${lyric}</note>`).join('')
    + '</measure></part></score-partwise>';
  const elided = (first, spacer, second) => `<lyric number="1"><syllabic>end</syllabic>`
    + `<text>${first}</text><elision>${spacer}</elision>`
    + `<syllabic>single</syllabic><text>${second}</text></lyric>`;

  /** Each elision's text after optimizing, in document order. */
  const elisions = (musicXml) => {
    const parsed = new DOMParser().parseFromString(score._optimizeMusicXml(musicXml), 'text/xml');
    return Array.from(parsed.querySelectorAll('elision')).map(elision => elision.textContent);
  };

  it('should leave a no-break space, which Verovio reads as a space', () => {
    const musicXml = scoreXml(elided('n\u00e9', '\u00a0', '!'));
    expect(score._optimizeMusicXml(musicXml)).toBe(musicXml);
  });

  it('should turn other whitespace into a no-break space', () => {
    // Verovio drops an elision holding only ASCII whitespace and draws a breve
    expect(elisions(scoreXml(elided('n\u00e9', ' ', '!'), elided('la', '\u2009\u2009', '?'))))
      .toEqual(['\u00a0', '\u00a0']);
  });

  it('should tell one from the other in a score carrying both', () => {
    // "te‿ha" in Spanish: two vowels on one note, which is what the breve is for
    expect(elisions(scoreXml(elided('te', '\u203f', 'ha'), elided('n\u00e9', ' ', '!'))))
      .toEqual(['\u203f', '\u00a0']);
  });
});


// ============================================================
// _optimizeMusicXml — flipped voice numbering
// ============================================================

describe('_optimizeMusicXml() — flipped voice numbering', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  const note = (voice, step, octave, stem, chord = false) =>
    `<note>${chord ? '<chord/>' : ''}<pitch><step>${step}</step><octave>${octave}</octave></pitch>`
    + `<duration>4</duration><voice>${voice}</voice><stem>${stem}</stem></note>`;

  /** A measure with the upper voice numbered 1, the way voices are normally written. */
  const normal = () => note(1, 'G', 5, 'up') + '<backup><duration>4</duration></backup>' + note(2, 'C', 4, 'down');
  /** The same measure with the numbering the other way round. */
  const inverted = () => note(1, 'C', 4, 'down') + '<backup><duration>4</duration></backup>' + note(2, 'G', 5, 'up');

  const scoreXml = (...measures) => `<score-partwise><part id="P1">${
    measures.map((measure, index) => `<measure number="${index + 1}">${measure}</measure>`).join('')
  }</part></score-partwise>`;

  /** Each measure's notes as 'voice:pitch', in document order. */
  function voicing(musicXml) {
    const parsed = new DOMParser().parseFromString(musicXml, 'text/xml');
    return [...parsed.querySelectorAll('measure')].map(measure =>
      [...measure.querySelectorAll('note')].map(note =>
        `${note.querySelector('voice').textContent}:${note.querySelector('step').textContent}`
        + note.querySelector('octave').textContent));
  }

  it('should renumber a measure written the other way round from those around it', () => {
    expect(voicing(score._optimizeMusicXml(scoreXml(normal(), inverted(), normal()))))
      .toEqual([['1:G5', '2:C4'], ['2:C4', '1:G5'], ['1:G5', '2:C4']]);
  });

  it('should leave a part whose voices are consistently written that way alone', () => {
    // A stem-up descant over a stem-down voice below is written this way throughout
    const musicXml = scoreXml(inverted(), inverted(), inverted());
    expect(score._optimizeMusicXml(musicXml)).toBe(musicXml);
  });

  it('should leave a measure whose voice carries a chord alone', () => {
    // A chorded voice holds two parts rather than one line, so it is not half of a pair
    const chorded = note(1, 'C', 4, 'down') + note(1, 'E', 4, 'down', true)
      + '<backup><duration>4</duration></backup>' + note(2, 'G', 5, 'up');
    const musicXml = scoreXml(normal(), chorded, normal());
    expect(score._optimizeMusicXml(musicXml)).toBe(musicXml);
  });

  it('should leave a measure with no measure of its own ordering beside it alone', () => {
    const musicXml = scoreXml(inverted(), normal());
    expect(score._optimizeMusicXml(musicXml)).toBe(musicXml);
  });

  it('should return a score with no stems untouched, without parsing it', () => {
    const musicXml = '<score-partwise><part id="P1"><measure number="1"/></part></score-partwise>';
    expect(score._optimizeMusicXml(musicXml)).toBe(musicXml);
  });
});


// ============================================================
// _optimizeMusicXml — words under a held melody
// ============================================================

describe('_optimizeMusicXml() — words under a held melody', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  const lyric = (text, number = 1) =>
    `<lyric number="${number}"><syllabic>single</syllabic><text>${text}</text></lyric>`;
  const note = (voice, duration, { lyrics = '', tie = '' } = {}) =>
    `<note><pitch><step>${voice === 1 ? 'G' : 'C'}</step><octave>${voice === 1 ? 5 : 4}</octave></pitch>`
    + `<duration>${duration}</duration>${tie ? `<tie type="${tie}"/>` : ''}<voice>${voice}</voice>${lyrics}</note>`;
  const rest = (duration) => `<note><rest/><duration>${duration}</duration><voice>1</voice></note>`;
  const backup = (duration) => `<backup><duration>${duration}</duration></backup>`;

  const scoreXml = (...measures) => `<score-partwise><part id="P1">${
    measures.map((measure, index) => `<measure number="${index + 1}">${measure}</measure>`).join('')
  }</part></score-partwise>`;

  /** The melody's own words, then the words still on the voice below it. */
  function words(musicXml) {
    const parsed = new DOMParser().parseFromString(musicXml, 'text/xml');
    const sung = (voice) => [...parsed.querySelectorAll('note')]
      .filter(note => note.querySelector('voice').textContent === String(voice))
      .flatMap(note => [...note.querySelectorAll('lyric > text')].map(text => text.textContent));
    return { melody: sung(1), below: sung(2) };
  }

  // The melody sings four quarters, then holds two halves while the voice below it finishes
  const melodyLine = note(1, 1, { lyrics: lyric('Where') }) + note(1, 1, { lyrics: lyric('all') })
    + note(1, 1, { lyrics: lyric('who') }) + note(1, 1, { lyrics: lyric('may') });
  const heldNotes = note(1, 2) + note(1, 2) + backup(4);

  it('should put the word the melody holds through on the melody\'s own note', () => {
    const below = note(2, 2, { lyrics: lyric('rest.') }) + note(2, 2);
    expect(words(score._optimizeMusicXml(scoreXml(melodyLine, heldNotes + below))))
      .toEqual({ melody: ['Where', 'all', 'who', 'may', 'rest.'], below: [] });
  });

  it('should take the word once, leaving the repeat on the voice that sings it', () => {
    // "may" falls between the melody's two held notes, so it stays where it is too
    const below = note(2, 1, { lyrics: lyric('rest,') }) + note(2, 1, { lyrics: lyric('may') })
      + note(2, 2, { lyrics: lyric('rest.') });
    expect(words(score._optimizeMusicXml(scoreXml(melodyLine, heldNotes + below))))
      .toEqual({ melody: ['Where', 'all', 'who', 'may', 'rest,'], below: ['may', 'rest.'] });
  });

  it('should not read the far end of a tie as an onset', () => {
    // The melody's second half note is the first still sounding, so there is nothing to
    // sing on it -- without this "more." would be taken as well
    const tied = note(1, 2, { tie: 'start' }) + note(1, 2, { tie: 'stop' }) + backup(4);
    const below = note(2, 1, { lyrics: lyric('rest,') }) + note(2, 1, { lyrics: lyric('may') })
      + note(2, 2, { lyrics: lyric('more.') });
    expect(words(score._optimizeMusicXml(scoreXml(melodyLine, tied + below))))
      .toEqual({ melody: ['Where', 'all', 'who', 'may', 'rest,'], below: ['may', 'more.'] });
  });

  it('should leave a word the engraving prints in parentheses', () => {
    // An aside the engraving has already marked as another voice's ("(I'm gonna live)"),
    // read per word since the brackets open and close on different syllables
    const below = note(2, 2, { lyrics: lyric('(rest') }) + note(2, 2, { lyrics: lyric('here).') });
    expect(words(score._optimizeMusicXml(scoreXml(melodyLine, heldNotes + below))).melody)
      .toEqual(['Where', 'all', 'who', 'may']);
  });

  it('should leave a run that starts where the melody is mid-word', () => {
    // The run below opens part-way through the melody's first held note, so that voice is
    // singing its own line ("(Were you there?)") -- its second word is left alone as well,
    // though that one does fall on a note the melody articulates
    const below = note(2, 1) + note(2, 1, { lyrics: lyric('(Were') })
      + note(2, 2, { lyrics: lyric('there?)') });
    expect(words(score._optimizeMusicXml(scoreXml(melodyLine, heldNotes + below))).melody)
      .toEqual(['Where', 'all', 'who', 'may']);
  });

  it('should leave a lyric line the melody is not mid-way through', () => {
    // Engraved as line 2 while the melody is singing line 1 ("Come home!")
    const below = note(2, 2, { lyrics: lyric('home!', 2) }) + note(2, 2);
    expect(words(score._optimizeMusicXml(scoreXml(melodyLine, heldNotes + below))).melody)
      .toEqual(['Where', 'all', 'who', 'may']);
  });

  it('should leave words under a melody that rests rather than holds', () => {
    // The tune changing hands, which _getMelodySwitchBoundaries reads for itself
    const below = note(2, 2, { lyrics: lyric('rest.') }) + note(2, 2);
    expect(words(score._optimizeMusicXml(scoreXml(melodyLine, rest(4) + backup(4) + below))).melody)
      .toEqual(['Where', 'all', 'who', 'may']);
  });

  it('should return a score whose words are all on the first voice untouched', () => {
    const musicXml = scoreXml(melodyLine);
    expect(score._optimizeMusicXml(musicXml)).toBe(musicXml);
  });
});


// ============================================================
// Lyric lines an instruction assigns to one pass
// ============================================================

describe('an instruction that names the pass a lyric line is sung on', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
    score._scoreData = { ...(score._scoreData ?? {}), scoreMetadata: { lang: 'en' } };
  });

  describe('_instructedPassNumber()', () => {
    it('should read a digit', () => {
      expect(score._instructedPassNumber('(4th verse)')).toBe(4);
    });

    it('should read a number the instruction spells out', () => {
      expect(score._instructedPassNumber('Chorus after fourth verse:')).toBe(4);
    });

    it('should prefer a digit where the text has both', () => {
      expect(score._instructedPassNumber('Chorus after verse 3 (third time)')).toBe(3);
    });

    it('should read nothing from an instruction that names no number', () => {
      expect(score._instructedPassNumber('(*Optional)')).toBe(null);
      expect(score._instructedPassNumber('(echo)')).toBe(null);
    });

    it('should not read a number word the score is not written in', () => {
      score._scoreData.scoreMetadata.lang = 'fr';
      expect(score._instructedPassNumber('Chorus after fourth verse:')).toBe(null);
      score._scoreData.scoreMetadata.lang = 'en';
    });

    it('should read the number words of the score\'s own language, in any spelling', () => {
      score._scoreData.scoreMetadata.lang = 'fr';
      expect(score._instructedPassNumber('Refrain après le quatrième couplet :')).toBe(4);
      expect(score._instructedPassNumber('(Première fois seulement)')).toBe(1);
      score._scoreData.scoreMetadata.lang = 'pt';
      expect(score._instructedPassNumber('(Segunda estrofe)')).toBe(2);
      score._scoreData.scoreMetadata.lang = 'en';
    });

    it('should read a number of two words as itself, not the ordinal inside it', () => {
      score._scoreData.scoreMetadata.lang = 'es';
      expect(score._instructedPassNumber('Coro después de la décima primera estrofa')).toBe(11);
      expect(score._instructedPassNumber('Coro después de la tercera estrofa')).toBe(3);
      score._scoreData.scoreMetadata.lang = 'en';
    });
  });

  describe('_lyricElementSoundingAt()', () => {
    // A claimed line is chosen by the section range that names it, not here -- see the
    // claimed-line fixture in extract-lyric-stanzas.test.js
    it('should line @n up with the pass', () => {
      const verses = [...new DOMParser().parseFromString(
        '<m><verse n="1" ch-lyric-line-id="1.1"><syl>one</syl></verse>'
          + '<verse n="2" ch-lyric-line-id="1.2"><syl>two</syl></verse></m>',
        'text/xml').querySelectorAll('verse')];
      expect(score._lyricElementSoundingAt(verses, 2, false)).toBe(1);
      expect(score._lyricElementSoundingAt(verses, 1, false)).toBe(0);
    });

    it('should take the first line where the music is single-line', () => {
      const verses = [...new DOMParser().parseFromString(
        '<m><verse n="1"><syl>one</syl></verse><verse n="2"><syl>two</syl></verse></m>',
        'text/xml').querySelectorAll('verse')];
      expect(score._lyricElementSoundingAt(verses, 3, true)).toBe(0);
    });
  });
});


// ============================================================
// A staff that joins in from a named verse
// ============================================================

describe('a descant marked with the verse it joins in on', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  /** An MEI with a descant staff above the melody's, and a direction over it. */
  const scoreWith = (text) => new DOMParser().parseFromString(
    `<music><body><mdiv><score><section><measure>
       <staff n="1"><layer>
         <note xml:id="d" ch-chord-position="0"><verse n="3"><syl>high</syl></verse></note>
       </layer></staff>
       <staff n="2"><layer>
         <note xml:id="m" ch-melody="" ch-chord-position="0"><verse n="1"><syl>sing</syl></verse></note>
       </layer></staff>
       <dir place="above" staff="1" ch-chord-position="0">${text}</dir>
     </measure></section></score></mdiv></body></music>`, 'text/xml');

  const entersAtFor = (text) => {
    score._scoreData = { meiParsed: scoreWith(text), scoreMetadata: { lang: 'en', textBlocks: [] } };
    score._markInstructedLyricLines();
    return [...score._scoreData.staffEntersAtVerse];
  };

  it('should read the verse a descant joins in on', () => {
    expect(entersAtFor('Optional descant (with verse 3) for voice or instrument')).toEqual([[1, 3]]);
  });

  it('should read one the score spells out', () => {
    expect(entersAtFor('Optional obbligato (second time)')).toEqual([[1, 2]]);
  });

  it('should leave a direction on the melody staff itself alone', () => {
    // Only a staff above the melody carries a descant; the melody's own staff carries the
    // instructions read elsewhere in _markInstructedLyricLines
    score._scoreData = {
      meiParsed: new DOMParser().parseFromString(
        `<music><body><mdiv><score><section><measure>
           <staff n="2"><layer>
             <note xml:id="m" ch-melody="" ch-chord-position="0"><verse n="1"><syl>sing</syl></verse></note>
           </layer></staff>
           <dir place="above" staff="2" ch-chord-position="0">Optional descant (with verse 3) for voice</dir>
         </measure></section></score></mdiv></body></music>`, 'text/xml'),
      scoreMetadata: { lang: 'en', textBlocks: [] },
    };
    score._markInstructedLyricLines();
    expect([...score._scoreData.staffEntersAtVerse]).toEqual([]);
  });

  it('should leave a descant that names no verse alone', () => {
    expect(entersAtFor('Optional descant for voice or instrument')).toEqual([]);
    expect(entersAtFor('Optional obbligato')).toEqual([]);
  });

  describe('a chorus line named for one pass', () => {
    /** Four verses, then a passage of `rows` lines with an instruction under the melody staff over it. */
    const chorusWith = (rows, dir = '<dir place="above" staff="2" ch-chord-position="1">Chorus after fourth verse:</dir>') => new DOMParser().parseFromString(
      `<music><body><mdiv><score><section><measure>
         <staff n="1"><layer>
           <note ch-melody="" ch-chord-position="0">${[1, 2, 3, 4].map(n => `<verse n="${n}"><syl>v${n}</syl></verse>`).join('')}</note>
           <note ch-melody="" ch-chord-position="1">${rows.map(n => `<verse n="${n}"><syl>c${n}</syl></verse>`).join('')}</note>
         </layer></staff>
         <staff n="2"><layer><note ch-chord-position="1"/></layer></staff>
         ${dir}
       </measure></section></score></mdiv></body></music>`, 'text/xml');
    const labels = (rows, dir) => {
      const meiParsed = chorusWith(rows, dir);
      score._scoreData = { meiParsed, scoreMetadata: { lang: 'en', textBlocks: [] } };
      score._markInstructedLyricLines();
      return [...meiParsed.querySelectorAll('verse')].map(verse =>
        [verse.textContent, verse.getAttribute('label'), verse.getAttribute('ch-pass')]);
    };

    it('should label a passage stacking fewer lines than the verses a chorus, its last line the pass\'s alternate', () => {
      // "O Thou Rock of Our Salvation": two chorus texts after four verses, the second sung after verse 4
      expect(labels([1, 2]).slice(4)).toEqual([['c1', 'chorus', null], ['c2', 'chorus', '4']]);
      expect(labels([1, 2]).slice(0, 4).every(([, label]) => label === null)).toBe(true);
    });

    it('should read one placed under the melody staff, as resource-parser places words between a hymn\'s staves', () => {
      const under = '<dir place="below" staff="1" ch-chord-position="1">(4th verse)</dir>';
      expect(labels([1, 2], under).slice(4)).toEqual([['c1', 'chorus', null], ['c2', 'chorus', '4']]);
    });

    it('should leave a passage stacking as many lines as the verses unlabelled', () => {
      expect(labels([1, 2, 3, 4]).slice(4).map(([, label]) => label)).toEqual([null, null, null, null]);
    });
  });

  describe('parts read past printed asides', () => {
    const parse = xml => new DOMParser().parseFromString(xml, 'text/xml');

    it('should count a chord with a note in parentheses as one part sounding', () => {
      // "Mother, Tell Me the Story": a "2nd time" alternative under the melody, its notehead in parentheses
      const layer = parse(`<layer>
        <chord dur.ppq="4"><note/><note head.mod="paren"/></chord>
        <chord dur.ppq="4"><note/><note/></chord>
      </layer>`).documentElement;
      expect(score._countMeasureVoices([layer], {})).toEqual({ 1: 1, 2: 1 });
    });

    it('should count voices by written note values where the score has no @dur.ppq', () => {
      // Two layers: triplet eighths over a quarter, then a dotted quarter and eighth over a half
      const layers = [...parse(`<staff>
        <layer><tuplet num="3" numbase="2"><note dur="8"/><note dur="8"/><note dur="8"/></tuplet>
          <note dur="4" dots="1"/><note dur="8"/></layer>
        <layer><note dur="4"/><note grace="unacc" dur="8"/><note dur="2"/></layer>
      </staff>`).querySelectorAll('layer')];
      expect(score._countMeasureVoices(layers, {})).toEqual({ 2: 5 });
    });

    it('should open a parts section only at words naming who sings', () => {
      // A pronunciation line ("(frer", "too-lay") or a pass ("2nd time") isn't a change of voicing
      const texts = ['(frer', 'too-lay', '2nd time', 'Duet', '제창'];
      const music = parse(`<music><body><mdiv><score><section>${Array.from({ length: 30 }, (_, k) => {
        const text = k % 5 === 0 && k ? texts[k / 5 - 1] : null;
        return `<measure xml:id="m${k}"><staff n="1"><layer><note xml:id="n${k}"/></layer></staff>${
          text ? `<dir place="below" startid="#n${k}">${text}</dir>` : ''}</measure>`;
      }).join('')}</section></score></mdiv></body></music>`);
      const subMeasures = [...music.querySelectorAll('measure')].map(measure => [measure]);
      const byElementId = Object.fromEntries(subMeasures.map((_, k) => [`n${k}`, k]));
      score._scoreData = { subMeasuresById: {} };
      const found = score._getPartsSegmentBoundaries({ subMeasures }, [], { byElementId, qstamps: [] });
      expect(found.map(boundary => boundary.atSubMeasure)).toEqual([0, 20, 25]);
    });
  });

  describe('_stavesPlayingIn()', () => {
    beforeAll(() => {
      score._scoreData = {
        staffNumbers: [1, 2, 3],
        staffEntersAtVerse: new Map([[1, 3]]),
      };
    });

    it('should leave the staff out of the verses before it joins in', () => {
      expect(score._stavesPlayingIn(1)).toEqual([2, 3]);
      expect(score._stavesPlayingIn(2)).toEqual([2, 3]);
    });

    it('should include it from that verse on', () => {
      expect(score._stavesPlayingIn(3)).toEqual([1, 2, 3]);
      expect(score._stavesPlayingIn(4)).toEqual([1, 2, 3]);
    });

    it('should read a marker given as a string, and treat none as the first verse', () => {
      expect(score._stavesPlayingIn('3')).toEqual([1, 2, 3]);
      expect(score._stavesPlayingIn(null)).toEqual([2, 3]);
    });

    it('should name every staff where no instruction said otherwise', () => {
      score._scoreData.staffEntersAtVerse = new Map();
      expect(score._stavesPlayingIn(1)).toEqual([1, 2, 3]);
    });
  });
});


// ============================================================
// _optimizeMusicXml — credit styling
// ============================================================
describe('_optimizeMusicXml() — credit styling', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  /** One credit from the runs given, each `[attributes, text]`. */
  const creditXml = (...runs) =>
    `<score-partwise><credit page="1">${
      runs.map(([attributes, text]) => `<credit-words ${attributes}>${text}</credit-words>`).join('')
    }</credit></score-partwise>`;

  /** The credit's runs after the fix, as `[fontStyle/fontWeight, text]`. */
  function runsOf(musicXml) {
    const parsed = new DOMParser().parseFromString(musicXml, 'text/xml');
    return [...parsed.querySelectorAll('credit-words')].map(run =>
      [`${run.getAttribute('font-style')}/${run.getAttribute('font-weight')}`, run.textContent]);
  }

  it('should return a score with no credits untouched, without parsing it', () => {
    expect(score._optimizeMusicXml('<score-partwise/>')).toBe('<score-partwise/>');
  });

  it('should read italic and bold out of the font name', () => {
    const musicXml = creditXml(['font-family="McKay Neue ldsLat Italic, text"', 'Words: ']);
    expect(runsOf(score._optimizeMusicXml(musicXml))).toEqual([['italic/null', 'Words: ']]);
  });

  it('should leave a credit of one run for its <rend> to carry', () => {
    const musicXml = creditXml(['font-style="italic"', 'Paroles : Stephen A. Reynolds']);
    expect(runsOf(score._optimizeMusicXml(musicXml)))
      .toEqual([['italic/null', 'Paroles : Stephen A. Reynolds']]);
  });

  it('should merge a credit\u2019s runs into one, marking the styled ones up', () => {
    // Only the first run carries a position, so Verovio would scatter the rest
    const musicXml = creditXml(
      ['default-x="183" default-y="1159" font-style="italic"', 'Words: '],
      ['font-style="normal"', 'Anon.'],
    );

    // The space between the runs moves out of the <em> it was engraved inside
    expect(runsOf(score._optimizeMusicXml(musicXml)))
      .toEqual([['normal/normal', '<em>Words:</em> Anon.']]);
  });

  it('should mark a bold run up as <strong>', () => {
    const musicXml = creditXml(
      ['font-weight="bold"', 'Note: '],
      ['', 'sung a cappella'],
    );
    expect(runsOf(score._optimizeMusicXml(musicXml))[0][1]).toBe('<strong>Note:</strong> sung a cappella');
  });

  it('should set the merged credit\u2019s font aside, since Verovio drops it', () => {
    const musicXml = creditXml(
      ['font-family="McKay Neue ldsLat Italic, text" font-size="7"', 'Words: '],
      ['font-family="McKay Neue ldsLat, text"', 'Anon.'],
    );
    score._optimizeMusicXml(musicXml);

    // Keyed by the text the block will be read from, with the styling words dropped
    // from the family name now that font-style carries them
    expect(score._textBlockStyles.get('<em>Words:</em> Anon.'))
      .toEqual([{ fontFamily: 'McKay Neue ldsLat, text', fontSize: '7', halign: null, y: null, x: null, page: 1, creditType: null }]);
  });

  it('should set the credit\u2019s halign aside, since Verovio reads justify instead', () => {
    // A title centered on the page but justified left, as Finale engraves them
    const musicXml = creditXml(['justify="left" halign="center"', 'Llevaremos Su verdad al mundo']);
    score._optimizeMusicXml(musicXml);

    expect(score._textBlockStyles.get('Llevaremos Su verdad al mundo')[0].halign).toBe('center');
  });

  it('should set aside each of two credits with the same text', () => {
    // A title, and the same title repeated as page 2's running header
    const musicXml = '<score-partwise>' +
      '<credit page="1"><credit-words font-size="16" default-y="1586">Venez, joyeux !</credit-words></credit>' +
      '<credit page="2"><credit-words font-size="16" default-y="1570">Venez, joyeux !</credit-words></credit>' +
      '</score-partwise>';
    score._optimizeMusicXml(musicXml);

    expect(score._textBlockStyles.get('Venez, joyeux !').map(style => [style.page, style.y]))
      .toEqual([[1, 1586], [2, 1570]]);
  });

  it('should put a credit on page 1', () => {
    const musicXml = `<score-partwise><credit page="2"><credit-words>Words: Anon.</credit-words></credit></score-partwise>`;
    const parsed = new DOMParser().parseFromString(score._optimizeMusicXml(musicXml), 'text/xml');
    expect(parsed.querySelector('credit').getAttribute('page')).toBe('1');
  });
});


// ============================================================
// _optimizeMusicXml — repeat structure
// ============================================================
describe('_optimizeMusicXml() — repeat structure', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  const scoreXml = (...parts) =>
    `<score-partwise><part id="P1"><measure number="1">${parts.join('')}</measure></part></score-partwise>`;

  /** Every ending's @number, in document order. */
  const numbers = (musicXml) =>
    [...new DOMParser().parseFromString(musicXml, 'text/xml').querySelectorAll('ending')]
      .map(ending => ending.getAttribute('number'));

  it('should number an ending from the label it prints, and its stop with it', () => {
    // "See the Mighty Priesthood Gathered": the label is engraved as text, not as @number
    const musicXml = scoreXml('<ending number="" type="start">1. 2.</ending>', '<ending number="" type="stop"/>');
    expect(numbers(score._optimizeMusicXml(musicXml))).toEqual(['1,2', '1,2']);
  });

  it('should correct a number that disagrees with the printed label', () => {
    // "Ring Out, Wild Bells": engraved "1. 2.", numbered 1, so Verovio reads one repeat
    const musicXml = scoreXml('<ending number="1" type="start">1. 2.</ending>', '<ending number="1" type="stop"/>');
    expect(numbers(score._optimizeMusicXml(musicXml))).toEqual(['1,2', '1,2']);
  });

  it('should leave an ending that agrees with its label, without re-serializing', () => {
    const musicXml = scoreXml('<ending number="1, 2" type="start">1. 2.</ending>', '<ending number="1, 2" type="stop"/>');
    expect(score._optimizeMusicXml(musicXml)).toBe(musicXml);
  });

  it('should leave an ending whose label carries no number', () => {
    const musicXml = scoreXml('<ending number="" type="start">last time</ending>', '<ending number="" type="stop"/>');
    expect(score._optimizeMusicXml(musicXml)).toBe(musicXml);
  });

  it('should not carry one ending’s correction into the next', () => {
    const musicXml = scoreXml(
      '<ending number="" type="start">1. 2.</ending>', '<ending number="" type="stop"/>',
      '<ending number="3" type="start">3.</ending>', '<ending number="3" type="discontinue"/>');
    expect(numbers(score._optimizeMusicXml(musicXml))).toEqual(['1,2', '1,2', '3', '3']);
  });

  it('should drop time-only from a "to Coda", which Verovio reads instead of the jump', () => {
    // "Close as a Quiet Prayer": with @time-only the jump is left out of the expansion
    const musicXml = scoreXml('<direction><sound time-only="3" tocoda="42"/></direction>');
    const sound = new DOMParser().parseFromString(score._optimizeMusicXml(musicXml), 'text/xml').querySelector('sound');
    expect(sound.hasAttribute('time-only')).toBe(false);
    expect(sound.getAttribute('tocoda')).toBe('42');
  });

  it('should keep time-only where there is no jump beside it', () => {
    const musicXml = scoreXml('<direction><sound fine="yes" time-only="4"/></direction>');
    expect(score._optimizeMusicXml(musicXml)).toBe(musicXml);
  });
});


// ============================================================
// _optimizeMusicXml — Finale's chords as words, fingerings as articulations
// ============================================================
describe('_optimizeMusicXml() — chords and fingerings Finale writes as something else', { timeout: 30000 }, () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  const note = (step, notations = '') => `<note><pitch><step>${step}</step><octave>4</octave></pitch>`
    + `<duration>1</duration><voice>1</voice><type>quarter</type>${notations}</note>`;
  const scoreXml = (...parts) => `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0">`
    + '<part-list><score-part id="P1"><part-name>Voice</part-name></score-part></part-list><part id="P1"><measure number="1">'
    + '<attributes><divisions>1</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>'
    + `${parts.join('')}</measure></part></score-partwise>`;
  // As the Spanish files write a chord: the root, then any suffix in smaller type
  const wordChord = (...words) => '<direction placement="above"><direction-type>'
    + words.map((text, index) => `<words font-size="${index ? 7 : 9}">${text}</words>`).join('')
    + '</direction-type><staff>1</staff></direction>';
  const parse = (musicXml) => new DOMParser().parseFromString(musicXml, 'text/xml');
  const harmonies = (musicXml) => [...parse(score._optimizeMusicXml(musicXml)).querySelectorAll('harmony')]
    .map(harmony => [harmony.querySelector('root-step').getAttribute('text'), harmony.querySelector('root-step').textContent,
      harmony.querySelector('root-alter')?.textContent ?? '0', harmony.querySelector('kind').getAttribute('text'),
      harmony.querySelector('kind').textContent].join(' '));
  const harmony = '<harmony><root><root-step>C</root-step></root><kind>major</kind></harmony>';
  /** Loads a score without drawing it. */
  const load = async (musicXml, options) => {
    ChScore.prototype._drawScore = function () {};
    try {
      await score.load('musicxml', { scoreContent: musicXml }, options);
    } finally {
      ChScore.prototype._drawScore = origDrawScore;
    }
  };

  it('should make solfège chords written as words into harmony, keeping the printed text', () => {
    // "Soy un hijo de Dios" (CSB-es 2)
    const musicXml = scoreXml(wordChord('Do'), note('C'), wordChord('La', '7'), note('E'),
      wordChord('sol m '), note('G'), wordChord('(fa# dim)'), note('F'));
    expect(harmonies(musicXml)).toEqual(['Do C 0  major', 'La A 0 7 dominant', 'sol G 0  m minor', '(fa F 1  dim) diminished']);
    expect(score._optimizeMusicXml(musicXml)).not.toContain('<words');
  });

  it('should read the suffixes and a bass', () => {
    const musicXml = scoreXml(wordChord('Sib'), note('B'), wordChord('Re m7'), note('D'), wordChord('Sol7sus4'), note('G'),
      wordChord('Do/Mi'), note('C'));
    expect(harmonies(musicXml)).toEqual(['Si B -1  major', 'Re D 0  m7 minor-seventh', 'Sol G 0 7sus4 suspended-fourth',
      'Do C 0 /Mi major']);
  });

  it('should leave words that are not a chord alone', () => {
    const others = [wordChord('La melodía'), wordChord('Do', ' re mi'), wordChord('(Sol'), wordChord('Fa mmm'),
      '<direction placement="below"><direction-type><words>Do</words></direction-type></direction>',
      '<direction placement="above"><direction-type><words>Fa</words></direction-type><sound tempo="80"/></direction>'];
    for (const other of others) expect(harmonies(scoreXml(other, note('C'))), other).toEqual([]);
  });

  it('should leave word chords alone in a file that writes its chords as harmony', () => {
    const musicXml = scoreXml(harmony, note('C'), wordChord('(Fa)'), note('F'));
    expect(parse(score._optimizeMusicXml(musicXml)).querySelectorAll('harmony')).toHaveLength(1);
  });

  // As Finale writes a chord it couldn't export ("I Am a Child of God", CSB 2)
  const markedChord = (text) => '<direction><direction-type>'
    + `<?DoletFinale Unrecognized chord suffix "${text}" exported as text in part P1, measure 1?>`
    + `<words default-y="16" justify="center">${text}</words></direction-type><staff>1</staff></direction>`;

  it('should make a chord Finale marks as exported as text into harmony', () => {
    const musicXml = scoreXml(harmony, note('C'), markedChord('(G)'), note('G'), markedChord('Dsus4(add2)'), note('D'),
      markedChord('Fadd9#11'), note('F'));
    expect(harmonies(musicXml)).toEqual([' C 0  major', '(G G 0 ) major', 'D D 0 sus4(add2) suspended-fourth',
      'F F 0 add9#11 major']);
    expect(score._optimizeMusicXml(musicXml)).not.toMatch(/<words|ch-finale-chord/);
  });

  it('should leave a chord by letter that Finale doesn’t mark', () => {
    const unmarked = '<direction placement="above"><direction-type><words>(G)</words></direction-type></direction>';
    expect(harmonies(scoreXml(unmarked, note('G')))).toEqual([]);
    expect(harmonies(scoreXml(harmony, note('C'), unmarked, note('G')))).toHaveLength(1);
  });

  it('should give Chorister the chords in solfège, on the notes the words were above', async () => {
    await load(scoreXml(wordChord('Do'), note('C'), note('D'), wordChord('sol m'), note('G'), note('C')));
    expect(score._scoreData.features.hasChordSets).toBe(true);
    const chordSet = score._scoreData.chordSetsById.default;
    expect(Object.entries(chordSet.chordPositionRefs).map(([chordPosition, chordInfo]) => [chordPosition, chordInfo.text]))
      .toEqual([['0', 'Do'], ['2', 'sol m']]);
    expect(score._scoreData.meiParsed.querySelectorAll('dir')).toHaveLength(0);
  });

  /** Each chord's text as Chorister reads it from Verovio's MEI. */
  const chordTexts = async (musicXml) => {
    await load(musicXml);
    return Object.values(score._scoreData.chordSetsById.default.chordPositionRefs).map(chordInfo => chordInfo.text);
  };

  it('should print a chord as its elements\' @text give it, where Verovio would not', async () => {
    // As resource-parser writes them: the bass printed in solfège with the closing parenthesis, and
    // degrees kind@text already prints
    const optional = '<harmony><root><root-step text="(Do">C</root-step></root><kind text="">major</kind>'
      + '<bass><bass-step text="Mi)">E</bass-step><bass-alter>-1</bass-alter></bass></harmony>';
    const added = '<harmony><root><root-step>D</root-step></root><kind text="sus4(add2)">suspended-fourth</kind>'
      + '<degree print-object="no"><degree-value>2</degree-value><degree-alter>0</degree-alter><degree-type>add</degree-type></degree></harmony>';
    // As Finale writes "C7(sus4)/G" ("God's Gracious Love", HHC 1013), and a degree it prints
    const suspended = '<harmony><root><root-step>C</root-step></root><kind parentheses-degrees="yes" text="7">suspended-fourth</kind>'
      + '<bass arrangement="horizontal"><bass-step>G</bass-step></bass>'
      + '<degree print-object="no"><degree-value>7</degree-value><degree-alter>0</degree-alter><degree-type>add</degree-type></degree></harmony>';
    const altered = '<harmony><root><root-step>G</root-step></root><kind parentheses-degrees="yes" text="m7">minor-seventh</kind>'
      + '<degree><degree-value>5</degree-value><degree-alter>-1</degree-alter><degree-type>alter</degree-type></degree></harmony>';
    expect(await chordTexts(scoreXml(optional, note('C'), added, note('D'), suspended, note('C'), altered, note('G'))))
      .toEqual(['(Do/Mib)', 'Dsus4(add2)', 'C7(sus4)/G', 'Gm7(b5)']);
  });

  it('should leave a chord Verovio already prints as written', () => {
    const musicXml = scoreXml('<harmony><root><root-step>C</root-step></root><kind text="">major</kind>'
      + '<bass arrangement="horizontal"><bass-step>E</bass-step></bass></harmony>', note('C'));
    expect(score._optimizeMusicXml(musicXml)).toBe(musicXml);
  });

  // "I Will Walk with Jesus" (1004): a chord's two fingerings, one above the other, on its top note
  const fingeredNote = note('B', '<notations><articulations>'
    + '<?DoletFinale Unknown character 53 exported as other-articulation?>'
    + '<other-articulation default-x="1" default-y="16" placement="above">5</other-articulation>'
    + '<?DoletFinale Unknown character 49 exported as other-articulation?>'
    + '<other-articulation default-x="1" default-y="4" placement="above">1</other-articulation>'
    + '</articulations></notations>');

  it('should make a digit written as an articulation into a fingering on the same note, nearest first', () => {
    const optimized = parse(score._optimizeMusicXml(scoreXml(fingeredNote, note('C'), note('D'), note('E'))));
    const fingerings = [...optimized.querySelectorAll('note')[0].querySelectorAll('notations > technical > fingering')];
    expect(fingerings.map(fingering => [fingering.textContent, fingering.getAttribute('placement'),
      fingering.getAttribute('default-x'), fingering.getAttribute('default-y')]))
      .toEqual([['1', 'above', '1', '4'], ['5', 'above', '1', '16']]);
    expect(optimized.querySelector('articulations')).toBeNull();
  });

  it('should keep other articulations, and a symbol written as one', () => {
    const musicXml = scoreXml(note('C', '<notations><articulations><accent/>'
      + '<other-articulation placement="below">3</other-articulation><other-articulation>+</other-articulation>'
      + '</articulations></notations>'), note('D'), note('E'), note('F'));
    const optimized = parse(score._optimizeMusicXml(musicXml));
    expect([...optimized.querySelector('articulations').children].map(child => child.localName + child.textContent))
      .toEqual(['accent', 'other-articulation+']);
    expect(optimized.querySelector('fingering').textContent).toBe('3');
  });

  it('should give Verovio the fingerings, shown with showFingeringMarks', async () => {
    await load(scoreXml(fingeredNote, note('C'), note('D'), note('E')), { showFingeringMarks: true });
    expect(score._scoreData.features.hasFingeringMarks).toBe(true);
    expect([...score._scoreData.meiParsed.querySelectorAll('fing')].map(fing => fing.textContent.trim())).toEqual(['1', '5']);
  });
});


// ============================================================
// _getScoreMetadata
// ============================================================
describe('_getScoreMetadata()', () => {
  let score;
  const parser = new DOMParser();

  /** A minimal MEI header, plus whatever page blocks a test needs. */
  function buildMei({ fileDesc = '', pgHead = '', pgFoot = '' } = {}) {
    return parser.parseFromString(
      `<mei><meiHead><fileDesc>${fileDesc}</fileDesc></meiHead>` +
      `<music><body><mdiv><score>${pgHead}${pgFoot}</score></mdiv></body></music></mei>`,
      'text/xml'
    );
  }

  /** textBlocks of a given `type`, as their `.html`. */
  function typed(metadata, type) {
    return metadata.textBlocks.filter(block => block.type === type).map(block => block.html);
  }

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  it('should read what the score says about itself', () => {
    const metadata = score._getScoreMetadata(buildMei({ fileDesc: `
      <titleStmt><title>Come, Follow Me</title>
        <respStmt>
          <persName role="composer">John Nicholson</persName>
          <persName role="lyricist">Samuel McBurney</persName>
        </respStmt>
      </titleStmt>
      <pubStmt>
        <date isodate="1985">1985</date>
        <distributor>Some Publisher</distributor>
        <availability>Public domain</availability>
      </pubStmt>` }));

    expect(metadata.title).toBe('Come, Follow Me');
    expect(metadata.contributors).toEqual([
      { role: 'composer', name: 'John Nicholson' },
      { role: 'lyricist', name: 'Samuel McBurney' },
    ]);
    // @isodate is preferred over the printed text
    expect(metadata.date).toBe('1985');
    expect(metadata.distributor).toBe('Some Publisher');
    expect(metadata.availability).toBe('Public domain');
  });

  it('should leave every field optional', () => {
    const metadata = score._getScoreMetadata(buildMei());

    expect(metadata.title).toBeNull();
    expect(metadata.date).toBeNull();
    expect(metadata.distributor).toBeNull();
    // An empty respStmt yields no contributors rather than failing
    expect(metadata.contributors).toEqual([]);
    expect(metadata.textBlocks).toEqual([]);
  });

  it('should keep line breaks in a text block but lose stray whitespace', () => {
    const metadata = score._getScoreMetadata(buildMei({
      pgHead: '<pgHead><rend halign="center" valign="top" xml:id="h1">  Hymns   of   Praise <lb/>' +
              '  <rend>second</rend>   line  </rend></pgHead>',
    }));

    expect(metadata.textBlocks).toEqual([{
      html: 'Hymns of Praise\nsecond line',
      text: 'Hymns of Praise\nsecond line',
      halign: 'center',
      valign: 'top',
      fontFamily: null,
      fontSize: null,
      y: null,
      x: null,
      elementId: 'h1',
      group: 0,
      page: 1,
      // Centered but multi-line with no font size to break a tie against anything
      // else on the page -- not read as a title, so it falls to the footnote catch-all.
      type: 'footnote',
    }]);
  });

  it('should carry a text block’s font family and size', () => {
    const metadata = score._getScoreMetadata(buildMei({
      pgHead: '<pgHead><rend fontfam="McKay Neue ldsLat" fontsize="7">Words: Anon.</rend></pgHead>',
    }));

    expect(metadata.textBlocks[0].fontFamily).toBe('McKay Neue ldsLat');
    expect(metadata.textBlocks[0].fontSize).toBe('7');
  });

  it('should mark a styled text block up as <em>/<strong>, a line at a time', () => {
    const metadata = score._getScoreMetadata(buildMei({
      pgHead: '<pgHead><rend fontstyle="italic">Words: Anon.<lb/>Music: J. Battishill</rend>' +
              '<rend fontweight="bold">Second verse sung a cappella</rend></pgHead>',
    }));

    // Found by their words: the credit is an attribution, which sorts to the end of the blocks
    const credit = metadata.textBlocks.find(block => block.text.startsWith('Words:'));
    const note = metadata.textBlocks.find(block => block.text.startsWith('Second'));

    expect(credit.html).toBe('<em>Words: Anon.</em>\n<em>Music: J. Battishill</em>');
    expect(note.html).toBe('<strong>Second verse sung a cappella</strong>');
    // The same words, for reading rather than printing
    expect(credit.text).toBe('Words: Anon.\nMusic: J. Battishill');
  });

  it('should mark a styled run inside a text block up where it sits', () => {
    const metadata = score._getScoreMetadata(buildMei({
      pgHead: '<pgHead><rend>Air from <rend fontstyle="italic">Orpheus</rend></rend></pgHead>',
    }));

    expect(metadata.textBlocks[0].html).toBe('Air from <em>Orpheus</em>');
    expect(metadata.textBlocks[0].text).toBe('Air from Orpheus');
  });

  it('should carry a block’s printed lines as newlines, not paragraph markup', () => {
    const metadata = score._getScoreMetadata(buildMei({
      pgHead: '<pgHead><rend halign="center">Sweet Hour of Prayer</rend></pgHead>',
      pgFoot: '<pgFoot><rend>3. Sweet hour of prayer<lb/>That calls me from a world of care</rend></pgFoot>',
    }));

    // <p> is the TSV export's own wrapper (see extract_to_tsv.py), not something a
    // score says -- a block is the words printed, and <lb/> is where they break.
    expect(metadata.title).toBe('Sweet Hour of Prayer');
    expect(typed(metadata, 'stanza')).toEqual(['3. Sweet hour of prayer\nThat calls me from a world of care']);
  });

  it('should read a verse set as prose as a stanza, and say it is wrapped', () => {
    // A verse printed below the music is wrapped to the width of the page rather than to the
    // tune, so two sung lines arrive as one printed line -- long enough that the guard
    // keeping performance notes out reads the verse as a note. Its own number says otherwise.
    const verse = '1. Jesus climbed the hill to the Garden still; his steps were heavy and slow.'
      + '<lb/>Love and a prayer took him there to the place only he could go.';
    const metadata = score._getScoreMetadata(buildMei({ pgFoot: `<pgFoot><rend>${verse}</rend></pgFoot>` }));

    expect(typed(metadata, 'stanza')).toHaveLength(1);
    // The words are the verse's; the line endings are the column's, so nothing downstream
    // reads them as where the music divides
    expect(metadata.textBlocks[0].wrapped).toBe(true);
  });

  it('should leave a long block with no verse number a footnote', () => {
    const note = 'This hymn may be sung as a duet, with the second verse taken by the choir '
      + 'and the congregation joining again at the refrain.';
    const metadata = score._getScoreMetadata(buildMei({ pgFoot: `<pgFoot><rend>${note}</rend></pgFoot>` }));

    expect(typed(metadata, 'stanza')).toEqual([]);
    expect(typed(metadata, 'footnote')).toEqual([note]);
  });

  it('should read a rights notice as an attribution across the line it is wrapped at', () => {
    const metadata = score._getScoreMetadata(buildMei({
      pgFoot: '<pgFoot><rend>This song may be copied for incidental,<lb/>' +
              'noncommercial church or home use.</rend></pgFoot>',
    }));

    expect(typed(metadata, 'attribution')).toHaveLength(1);
    expect(typed(metadata, 'stanza')).toEqual([]);
  });

  it('should not call a stanza wrapped where its printed lines are the tune’s', () => {
    const metadata = score._getScoreMetadata(buildMei({
      pgFoot: '<pgFoot><rend>3. Sweet hour of prayer<lb/>That calls me from a world of care</rend></pgFoot>',
    }));

    expect(metadata.textBlocks[0].type).toBe('stanza');
    expect(metadata.textBlocks[0].wrapped).toBe(false);
  });

  it('should still find the verse marker on a stanza printed in italics', () => {
    const metadata = score._getScoreMetadata(buildMei({
      pgFoot: '<pgFoot><rend fontstyle="italic">3. Sweet hour of prayer</rend>' +
              '<rend fontstyle="italic">1982. Text © someone</rend></pgFoot>',
    }));

    // The marker is behind the <em> the styling became, and the copyright year that
    // only looks like one is still dropped
    expect(typed(metadata, 'stanza')).toEqual(['<em>3. Sweet hour of prayer</em>']);
  });

  it('should collect only numbered verse blocks as stanzas', () => {
    const metadata = score._getScoreMetadata(buildMei({
      pgHead: '<pgHead><rend>Hymns of Praise</rend></pgHead>',
      pgFoot: '<pgFoot><rend>5. Prayer is the soul’s sincere desire<lb/>Uttered or unexpressed</rend>' +
              '<rend>6. The saints, in prayer, appear as one</rend>' +
              '<rend>Text: James Montgomery</rend></pgFoot>',
    }));

    // The title above and the attribution below are text blocks, but not stanzas
    expect(metadata.textBlocks.length).toBe(4);
    const stanzas = typed(metadata, 'stanza');
    expect(stanzas.length).toBe(2);
    // The verse number stays in the text, and the printed lines are kept
    expect(stanzas[0]).toBe('5. Prayer is the soul’s sincere desire\nUttered or unexpressed');
    expect(stanzas[1]).toBe('6. The saints, in prayer, appear as one');
  });

  it('should collect a stanza block that opens with an unmarked chorus, one item per verse/chorus', () => {
    // "He Is Born, the Divine Christ Child" prints its chorus before "1." — the whole
    // block still counts as a stanza block, chorus included, but each blank-line-
    // separated verse/chorus becomes its own stanzas entry.
    const metadata = score._getScoreMetadata(buildMei({
      pgHead: '<pgHead><rend>He is born, the Child divine,<lb/>' +
              'Sing all around and pipe and reed;<lb/><lb/>' +
              '1. For long ago the prophets said<lb/>He would come to bless us all.</rend></pgHead>',
    }));

    expect(typed(metadata, 'stanza')).toEqual([
      'He is born, the Child divine,\nSing all around and pipe and reed;',
      '1. For long ago the prophets said\nHe would come to bless us all.',
    ]);
  });

  it('should drop a paragraph that opens with a year, not a verse marker, even inside a qualifying block', () => {
    const metadata = score._getScoreMetadata(buildMei({
      pgFoot: '<pgFoot><rend>1. Prayer is the soul’s sincere desire<lb/><lb/>' +
              '1982. Text © Hymnal Committee</rend></pgFoot>',
    }));

    expect(typed(metadata, 'stanza')).toEqual(['1. Prayer is the soul’s sincere desire']);
  });

  it('should prefer a centered, single-line printed title over titleStmt/title', () => {
    const metadata = score._getScoreMetadata(buildMei({
      fileDesc: '<titleStmt><title>Come, Follow Me</title></titleStmt>',
      pgHead: '<pgHead><rend halign="center" valign="top">His Eye Is on the Sparrow</rend></pgHead>',
    }));

    expect(metadata.title).toBe('His Eye Is on the Sparrow');
  });

  it('should prefer the credit’s halign over the one Verovio derived from justify', () => {
    // Finale engraves a title centered on the page but justified left, so Verovio writes
    // halign="left" onto the <rend> and the block reads as left-aligned. The credit's own
    // halign was set aside before conversion (see _optimizeMusicXml), and wins here.
    score._textBlockStyles = new Map([['Llevaremos Su verdad al mundo', [{ halign: 'center' }]]]);
    const metadata = score._getScoreMetadata(buildMei({
      pgHead: '<pgHead><rend halign="left" valign="top">Llevaremos Su verdad al mundo</rend>' +
              '<rend halign="center" valign="top">1 Nefi 1:1 | Alma 53:18–22</rend></pgHead>',
    }));

    expect(metadata.textBlocks[0].halign).toBe('center');
    // No credit style set aside for this one, so the <rend> still speaks for it
    expect(metadata.textBlocks[1].halign).toBe('center');
    expect(metadata.title).toBe('Llevaremos Su verdad al mundo');
    score._textBlockStyles = new Map();
  });

  it('should match credits with the same text to their own styles, in order', () => {
    // The page-1 title and its page-2 running header: each keeps its own page
    score._textBlockStyles = new Map([['Venez, joyeux !', [
      { halign: 'center', fontSize: '16', page: 1, y: 1586 },
      { halign: 'center', fontSize: '16', page: 2, y: 1570 },
    ]]]);
    const metadata = score._getScoreMetadata(buildMei({
      pgHead: '<pgHead><rend halign="center" valign="top">Venez, joyeux !</rend>' +
              '<rend halign="center" valign="top">Venez, joyeux !</rend></pgHead>',
    }));

    expect(metadata.textBlocks.map(block => block.page).sort()).toEqual([1, 2]);
    expect(metadata.title).toBe('Venez, joyeux !');
    score._textBlockStyles = new Map();
  });

  it('should fall back to titleStmt/title when no centered single-line block exists', () => {
    const withNoHeader = score._getScoreMetadata(buildMei({
      fileDesc: '<titleStmt><title>Come, Follow Me</title></titleStmt>',
    }));
    expect(withNoHeader.title).toBe('Come, Follow Me');

    // A centered block with a line break isn't a printed title -- it reads like a
    // multi-line lyrics/credits block instead
    const withMultilineCentered = score._getScoreMetadata(buildMei({
      fileDesc: '<titleStmt><title>Come, Follow Me</title></titleStmt>',
      pgHead: '<pgHead><rend halign="center">Come, Follow Me<lb/>a hymn</rend></pgHead>',
    }));
    expect(withMultilineCentered.title).toBe('Come, Follow Me');

    // A left-aligned single-line block isn't a printed title either
    const withLeftAligned = score._getScoreMetadata(buildMei({
      fileDesc: '<titleStmt><title>Come, Follow Me</title></titleStmt>',
      pgHead: '<pgHead><rend halign="left">Capo 3:</rend></pgHead>',
    }));
    expect(withLeftAligned.title).toBe('Come, Follow Me');
  });

  it('should take the largest centered heading as the title, whatever its order', () => {
    const metadata = score._getScoreMetadata(buildMei({
      pgHead: '<pgHead><rend halign="center" fontsize="7">Sacrament</rend>' +
              '<rend halign="center" fontsize="16">In Humility, Our Savior</rend>' +
              '<rend halign="center" fontsize="7">Alma 5:26–27</rend></pgHead>',
    }));

    expect(metadata.title).toBe('In Humility, Our Savior');
    expect(typed(metadata, 'supertitle')).toEqual(['Sacrament']);
    expect(typed(metadata, 'subtitle')).toEqual(['Alma 5:26–27']);
  });

  it('should read a centered block of several lines beside the title as neither', () => {
    // An unnumbered stanza printed beside the music is centered like a heading, and
    // reporting it as a subtitle would put a verse in the subtitle of half the corpus
    const metadata = score._getScoreMetadata(buildMei({
      pgHead: '<pgHead><rend halign="center" fontsize="16">Angels We Have Heard on High</rend>' +
              '<rend halign="center" fontsize="9">Angels we have heard on high<lb/>Sweetly singing o’er the plains</rend></pgHead>',
    }));

    expect(metadata.title).toBe('Angels We Have Heard on High');
    expect(typed(metadata, 'subtitle')).toEqual([]);
  });

  it('should let a title run to more than one printed line', () => {
    const metadata = score._getScoreMetadata(buildMei({
      pgHead: '<pgHead><rend halign="center" fontsize="16">Come, Ye Thankful<lb/>People, Come</rend>' +
              '<rend halign="center" fontsize="7">Mark 4:26–29</rend></pgHead>',
    }));

    expect(metadata.title).toBe('Come, Ye Thankful\nPeople, Come');
    expect(typed(metadata, 'subtitle')).toEqual(['Mark 4:26–29']);
  });

  it('should read neither printed verses nor a bare number as a heading', () => {
    const metadata = score._getScoreMetadata(buildMei({
      pgHead: '<pgHead><rend halign="center" fontsize="14">245</rend>' +
              '<rend halign="center" fontsize="16">This House We Dedicate to Thee</rend>' +
              '<rend halign="center" fontsize="9">1. This house we dedicate to Thee<lb/>2. Accept our gift</rend></pgHead>',
    }));

    expect(metadata.title).toBe('This House We Dedicate to Thee');
    expect(typed(metadata, 'supertitle')).toEqual([]);
    expect(typed(metadata, 'subtitle')).toEqual([]);
    expect(typed(metadata, 'number')).toEqual(['245']);
  });

  it('should compete for the title regardless of which container it printed in', () => {
    // The pgHead/pgFoot split is Verovio's own bucketing by y-position within the
    // merged credit block (see _optimizeMusicXml's cross-credit merge) -- not a
    // reliable position signal, so heading detection doesn't restrict itself to
    // pgHead. The largest centered, unclassified block still wins, wherever it landed.
    const metadata = score._getScoreMetadata(buildMei({
      pgHead: '<pgHead><rend halign="center" fontsize="16">Israel, Israel, God Is Calling</rend></pgHead>',
      pgFoot: '<pgFoot><rend halign="center" fontsize="20">Printed larger, but a footer</rend></pgFoot>',
    }));

    expect(metadata.title).toBe('Printed larger, but a footer');
  });

  it('should report no headings when the title came from titleStmt', () => {
    const metadata = score._getScoreMetadata(buildMei({
      fileDesc: '<titleStmt><title>Come, Follow Me</title></titleStmt>',
      pgHead: '<pgHead><rend halign="left" fontsize="7">Words: Anon.</rend></pgHead>',
    }));

    expect(metadata.title).toBe('Come, Follow Me');
    expect(typed(metadata, 'supertitle')).toEqual([]);
    expect(typed(metadata, 'subtitle')).toEqual([]);
  });

  it('should report a capo marking, wherever it is printed', () => {
    // Italics are read through: the marking is what the words say, styling and all
    const inHeader = score._getScoreMetadata(buildMei({
      pgHead: '<pgHead><rend halign="left" fontstyle="italic">Capo 5 :</rend></pgHead>',
    }));
    expect(typed(inHeader, 'capo')).toEqual(['<em>Capo 5 :</em>']);

    const inFooter = score._getScoreMetadata(buildMei({
      pgFoot: '<pgFoot><rend halign="left">Capo 3:</rend></pgFoot>',
    }));
    expect(typed(inFooter, 'capo')).toEqual(['Capo 3:']);

    // A block that only mentions a capo is prose, not the marking
    const inProse = score._getScoreMetadata(buildMei({
      pgHead: '<pgHead><rend halign="left">Guitarists may capo 3 to play along.</rend></pgHead>',
    }));
    expect(typed(inProse, 'capo')).toEqual([]);
  });

  it('should report printed numbers, and nothing else that has digits in it', () => {
    const metadata = score._getScoreMetadata(buildMei({
      pgHead: '<pgHead><rend halign="center"><strong>245</strong></rend>' +
              '<rend halign="center">0</rend>' +
              '<rend halign="center">3:7</rend>' +
              '<rend halign="center">2 Nephi 4</rend></pgHead>',
      pgFoot: '<pgFoot><rend halign="right">1</rend></pgFoot>',
    }));

    const numbers = metadata.textBlocks.filter(block => block.type === 'number').map(block => block.text.trim());
    expect(numbers).toEqual(['245', '1']);
  });
});


// ============================================================
// _normalizeTempos
// ============================================================
describe('_normalizeTempos()', () => {
  let score;
  const parser = new DOMParser();

  /** The <tempo> elements of a minimal MEI. */
  function tempoElements(...tempos) {
    return parser
      .parseFromString(`<mei><music>${tempos.join('')}</music></mei>`, 'text/xml')
      .querySelectorAll('tempo');
  }

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  it('should read a single metronome mark', () => {
    expect(score._normalizeTempos(tempoElements('<tempo mm="100" mm.unit="4"> = 100</tempo>'))).toEqual([
      { tempoNote: 'quarter', tempoLower: 100, tempoUpper: 100, tempoDefault: 100 },
    ]);
  });

  it('should take the middle of a printed range, and play it there', () => {
    const elements = tempoElements('<tempo mm="84" mm.unit="4" midi.bpm="84"> = 84-92</tempo>');
    const tempos = score._normalizeTempos(elements);

    expect(tempos).toEqual([{ tempoNote: 'quarter', tempoLower: 84, tempoUpper: 92, tempoDefault: 88 }]);
    expect(elements[0].getAttribute('mm')).toBe('88');
    expect(elements[0].getAttribute('midi.bpm')).toBe('88');
  });

  it('should count a dotted note as the beats it lasts', () => {
    const elements = tempoElements('<tempo mm="60" mm.unit="4" mm.dots="1"> = 60</tempo>');
    const tempos = score._normalizeTempos(elements);

    expect(tempos[0].tempoNote).toBe('quarter-dotted');
    // A dotted quarter is 1.5 quarter notes, so 60 of them is 90 quarter notes a minute
    expect(elements[0].getAttribute('midi.bpm')).toBe('90');
  });

  it('should report every mark, and skip text with no numbers in it', () => {
    const tempos = score._normalizeTempos(tempoElements(
      '<tempo mm="72" mm.unit="4"> = 72</tempo>',
      '<tempo>Slower</tempo>',
      '<tempo mm="120" mm.unit="2"> = 120</tempo>',
    ));

    expect(tempos.map(tempo => tempo.tempoDefault)).toEqual([72, 120]);
    expect(tempos.map(tempo => tempo.tempoNote)).toEqual(['quarter', 'half']);
  });

  it('should name the note from the SMuFL glyph it is engraved with', () => {
    // U+ECA3 metNoteHalfUp, U+ECB7 metAugmentationDot
    const tempos = score._normalizeTempos(tempoElements(
      '<tempo><rend glyph.auth="smufl"></rend> = 60</tempo>'));

    expect(tempos[0].tempoNote).toBe('half-dotted');
  });
});


// ============================================================
// _hyphenPositionsTable / _insertKnownHyphens
// ============================================================
describe('_hyphenPositionsTable() and _insertKnownHyphens()', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  afterEach(() => {
    score._scoreData = null;
  });

  it('should learn a hyphenated word, lowercased, from printed text', () => {
    const table = score._hyphenPositionsTable([], ['Pourquoi serais-je abattu ?']);
    expect(table).toEqual({ seraisje: [6] });
  });

  it('should strip leading/trailing punctuation before matching a hyphenated word', () => {
    const table = score._hyphenPositionsTable([], ['« Ében-Ézer »,']);
    expect(table).toEqual({ 'ébenézer': [4] });
  });

  it('should recognize the typographic and non-breaking hyphen variants Finale prints', () => {
    expect(score._hyphenPositionsTable([], ['rais‐je'])).toEqual({ raisje: [4] });
    expect(score._hyphenPositionsTable([], ['rais‑je'])).toEqual({ raisje: [4] });
  });

  it('should ignore tokens with no hyphen', () => {
    expect(score._hyphenPositionsTable([], ['Pourquoi baisser les bras ?'])).toEqual({});
  });

  it('should gather words from every text given', () => {
    const table = score._hyphenPositionsTable([], ['latter-day', 'all-gracious']);
    expect(table).toEqual({ latterday: [6], allgracious: [3] });
  });

  it('should learn already-hyphenated words passed directly, not just scanned from texts', () => {
    const table = score._hyphenPositionsTable(['latter-day', 'all-gracious']);
    expect(table).toEqual({ latterday: [6], allgracious: [3] });
  });

  it('should let a word found in printed text override the hard-coded list', () => {
    const table = score._hyphenPositionsTable(['latter-day'], ['lat-terday']);
    expect(table).toEqual({ latterday: [3] });
  });

  it('should keep a hard-coded entry that printed text does not mention', () => {
    const table = score._hyphenPositionsTable(['latter-day'], ['nothing relevant here']);
    expect(table).toEqual({ latterday: [6] });
  });

  it('should insert hyphens at the score’s looked-up positions', () => {
    score._scoreData = { hyphenPositions: { latterday: [6] } };
    expect(score._insertKnownHyphens('latterday')).toBe('latter-day');
  });

  it('should look past sentence punctuation ending the word', () => {
    // "In Adam-ondi-Ahman." ends every one of that hymn's verses, so the rejoined word
    // always arrives with its period attached.
    score._scoreData = { hyphenPositions: { adamondiahman: [4, 8] } };
    expect(score._insertKnownHyphens('AdamondiAhman.')).toBe('Adam-ondi-Ahman.');
  });

  it('should shift the looked-up positions past punctuation opening the word', () => {
    score._scoreData = { hyphenPositions: { latterday: [6] } };
    expect(score._insertKnownHyphens('“latterday')).toBe('“latter-day');
  });

  it('should look past punctuation at both edges at once', () => {
    score._scoreData = { hyphenPositions: score._hyphenPositionsTable([], ['Ében-Ézer']) };
    expect(score._insertKnownHyphens('“ébenézer!”')).toBe('“ében-ézer!”');
  });

  it('should leave a token with no letters alone', () => {
    score._scoreData = { hyphenPositions: { latterday: [6] } };
    expect(score._insertKnownHyphens('—')).toBe('—');
  });

  it('should return the word unchanged when it is not in the table', () => {
    score._scoreData = { hyphenPositions: {} };
    expect(score._insertKnownHyphens('latterday')).toBe('latterday');
  });

  it('should return the word unchanged with no score loaded (no _scoreData at all)', () => {
    expect(score._scoreData).toBeNull();
    expect(score._insertKnownHyphens('latterday')).toBe('latterday');
  });

  it('should fix a word the score splits differently than its printed lyrics', () => {
    // "serais-je" lands whole on one note the first time it is sung, so its hyphen
    // (embedded directly in that syllable text) already survives untouched -- but the
    // second time, the melody splits it "se" + "rais" + "je", and _wordBuilder rejoins
    // those with no hyphen at all: _insertKnownHyphens("seraisje") is what it actually
    // calls. The score's own printed lyrics, merged into hyphenPositions, fix that case.
    score._scoreData = {
      hyphenPositions: score._hyphenPositionsTable([], ['1. Pourquoi serais-je abattu ?']),
    };
    expect(score._insertKnownHyphens('seraisje')).toBe('serais-je');
  });
});


// ============================================================
// _continuesOverGap
// ============================================================
describe('_continuesOverGap()', () => {
  // Verse 2 (line 1.2) sings at 0-4 and again from 6; what is sung at 5 is the question.
  // Example: "I Know That My Savior Loves Me" (HHC), where verse 1 sings "The" and
  // verse 2 holds a "—" under it.
  function scoreWith(at5, { jumps = [] } = {}) {
    const score = Object.create(ChScore.prototype);
    score._scoreData = {};
    score._templateSyllableIndex = () => ({
      byChordPosition: new Map(at5 === null ? [] : [[5, at5]]),
      jumps: new Set(jumps),
    });
    return score;
  }
  const other = { lineId: '1.1', isHold: false };

  it('should carry a verse on where it holds a dash while another verse sings', () => {
    const score = scoreWith([other, { lineId: '1.2', isHold: true }]);
    expect(score._continuesOverGap(5, 6, ['1.2'])).toBe(true);
  });

  it('should not where the verse sings a word of its own there', () => {
    const score = scoreWith([other, { lineId: '1.2', isHold: false }]);
    expect(score._continuesOverGap(5, 6, ['1.2'])).toBe(false);
  });

  it('should not where nothing is sung at all', () => {
    expect(scoreWith(null)._continuesOverGap(5, 6, ['1.2'])).toBe(false);
  });

  it('should not where a repeated section or ending starts', () => {
    const score = scoreWith([other], { jumps: [6] });
    expect(score._continuesOverGap(5, 6, ['1.2'])).toBe(false);
  });

  it('should not over more than a pickup', () => {
    expect(scoreWith([other])._continuesOverGap(1, 6, ['1.2'])).toBe(false);
  });
});

// ============================================================
// _addChordPositionRun
// ============================================================
describe('_addChordPositionRun()', () => {
  const staves = [1, 2];
  const add = (ranges, run, lines = ['1.1']) =>
    Object.create(ChScore.prototype)._addChordPositionRun(ranges, run, lines, staves);

  it('should grow the last range where a syllable starts where it ends', () => {
    const ranges = [];
    add(ranges, [0, 2]);
    add(ranges, [2, 5]);
    expect(ranges).toEqual([{ start: 0, end: 5, staffNumbers: staves, lyricLineIds: ['1.1'] }]);
  });

  it('should open a range where playback jumps back into a repeat', () => {
    // Example: "Scatter Sunshine", whose chorus is sung twice from its own start
    const ranges = [];
    add(ranges, [17, 25]);
    add(ranges, [17, 23]);
    expect(ranges.map(range => [range.start, range.end])).toEqual([[17, 25], [17, 23]]);
  });

  it('should open a range where the stanza moves onto another lyric line', () => {
    // Example: "For All the Saints", whose verses end on the line every verse sings
    const ranges = [];
    add(ranges, [0, 12], ['1.2']);
    add(ranges, [12, 20], ['1.1']);
    expect(ranges.map(range => range.lyricLineIds)).toEqual([['1.2'], ['1.1']]);
  });

  it('should open a range over a gap the stanza does not carry on over', () => {
    // No score data, so no gap is carried over (see _continuesOverGap)
    const ranges = [];
    add(ranges, [0, 2]);
    add(ranges, [3, 5]);
    expect(ranges).toHaveLength(2);
  });
});

// ============================================================
// _mergePickupRuns
// ============================================================
describe('_mergePickupRuns()', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
    // Ten chord positions to a sub-measure, so a fragment inside one measure and one spanning
    // several are both spelled by choosing chord positions. One measure -- the one m15 opens
    // -- is written in two sub-measures, m15 and m16, so a fragment crossing that seam is
    // still inside one measure.
    const subMeasureCount = 30;
    const splitAt = 15;
    const measureOf = (index) => (index <= splitAt ? index : index - 1);
    score._scoreData = {
      staffNumbers: [1, 2],
      chordPositions: Array.from({ length: 300 },
        (_, cp) => ({ measureIndex: measureOf(Math.floor(cp / 10)) })),
      subMeasuresById: Object.fromEntries(Array.from({ length: subMeasureCount }, (_, index) => [
        `m${index}`,
        { subMeasureId: `m${index}`, measureIndex: measureOf(index),
          subMeasureIndex: index === splitAt + 1 ? 1 : 0 },
      ])),
      measures: Array.from({ length: subMeasureCount - 1 }, (_, index) => ({
        measureNumber: String(index + 1),
        subMeasureIds: index === splitAt
          ? [`m${splitAt}`, `m${splitAt + 1}`] : [`m${index <= splitAt ? index : index + 1}`],
      })),
    };
  });

  /**
   * A run as _getLyricsFromSyllables hands it on, its words as one syllable. `span` widens
   * the one chord position it starts on: `end` is where it stops sounding (exclusive),
   * `ecp`/`ecpEnd` where it lands in sung order.
   */
  function run(lyricLineId, label, words, chordPosition, span = {}) {
    const ecp = span.ecp ?? chordPosition;
    return {
      lyricLineId, type: span.type ?? 'verse', label,
      syllables: [{
        label, text: words, startsSection: span.startsSection ?? false,
        chordPositionRuns: [[chordPosition, span.end ?? chordPosition + 1]],
        expandedChordPositions: [ecp, (span.ecpEnd ?? ecp + 1) - 1],
      }],
    };
  }
  const words = (merged) => merged.syllables.map(syllable => syllable.text).join(' ');
  const starts = (merged) => merged.syllables.map(syllable => syllable.chordPositionRuns[0][0]);

  it('should merge a pickup into the verse its label names', () => {
    // Example: "Were You There" (HHC). Verse 2's first syllables sit on a pickup
    // before the repeat, so playback reaches them at the end of verse 1's pass —
    // a short run labelled "2." while sitting on lyric line 1.
    const pickup = run('1.1', '2.', 'Were you', 40);
    const verse2 = run('1.2', null, 'there when they crucified my Lord?', 0);

    const merged = score._mergePickupRuns([pickup, verse2], new Set());

    expect(merged.length).toBe(1);
    expect(merged[0].syllables[0].label).toBe('2.');
    // The pickup's words belong to the verse it names, not a stanza of their own
    expect(words(merged[0])).toBe('Were you there when they crucified my Lord?');
    // ...and it is sung first, so its chord positions come first
    expect(starts(merged[0])).toEqual([40, 0]);
  });

  it('should mark where a pickup joins its verse, so no line breaks there', () => {
    // Example: "I Know That My Savior Loves Me" (HHC, Spanish). Verse 2's "A-" sits in the
    // first ending and the repeat carries it into "quí", which the words join into one
    const pickup = run('1.1', '2.', 'A', 40);
    const verse2 = run('1.2', null, 'quí estoy yo en un bello lugar,', 0);
    const joins = new Set();

    score._mergePickupRuns([pickup, verse2], joins);

    expect([...joins]).toEqual([verse2.syllables[0]]);
  });

  it('should merge a pickup into the verse section after it, where sections were given', () => {
    // The same Spanish pickup, where a sections template puts it inside the chorus before
    // the verse: it starts no section of its own, and the verse section starts after it
    const pickup = run('1.1', '2.', 'A', 153, { type: 'chorus' });
    const verse2 = run('1.2', null, 'quí estoy yo en un bello lugar,', 1,
      { type: 'verse', startsSection: true });

    const merged = score._mergePickupRuns([pickup, verse2], new Set());

    expect(merged.length).toBe(1);
    expect(merged[0].type).toBe('verse');
  });

  it('should leave a run whose label matches its own lyric line', () => {
    const verse1 = run('1.1', '1.', 'Were you there', 0);
    const verse2 = run('1.2', null, 'Were you there', 40);

    expect(score._mergePickupRuns([verse1, verse2], new Set()).length).toBe(2);
  });

  it('should leave a pickup whose next run is already numbered', () => {
    const pickup = run('1.1', '2.', 'Were you', 40);
    const verse2 = run('1.2', '3.', 'there when they crucified', 0);

    expect(score._mergePickupRuns([pickup, verse2], new Set()).length).toBe(2);
  });

  it('should leave a pickup whose label names a different lyric line', () => {
    const pickup = run('1.1', '4.', 'Were you', 40);
    const verse2 = run('1.2', null, 'there when they crucified', 0);

    expect(score._mergePickupRuns([pickup, verse2], new Set()).length).toBe(2);
  });

  it('should merge a pickup whose label names the lyric line it already sits on', () => {
    // Example: "Because" (HHC), which prints verse 2's "2." on lyric line 2 rather
    // than on the line the pickup is engraved over. The label says nothing on its own,
    // so the music does: one measure, sung immediately before a verse reached by
    // jumping back into the repeat.
    const pickup = run('1.2', '2.', 'Because He', 142, { end: 145, ecpEnd: 145 });
    const verse2 = run('1.2', null, 'died for me, I’ll live again.', 14,
      { end: 70, ecp: 145, ecpEnd: 201 });

    const merged = score._mergePickupRuns([pickup, verse2], new Set());

    expect(merged.length).toBe(1);
    expect(merged[0].syllables[0].label).toBe('2.');
    expect(words(merged[0])).toBe('Because He died for me, I’ll live again.');
    expect(starts(merged[0])).toEqual([142, 14]);
  });

  it('should merge a pickup carrying no label at all', () => {
    // Example: "I'm Trying to Be like Jesus" (1989 CSB), which engraves the same shape
    // with no verse numbers printed anywhere.
    const pickup = run('1.2', null, 'I’m', 151, { end: 152, ecpEnd: 152 });
    const verse2 = run('1.2', null, 'trying to love my neighbor;', 23,
      { end: 103, ecp: 152, ecpEnd: 232 });

    const merged = score._mergePickupRuns([pickup, verse2], new Set());

    expect(merged.length).toBe(1);
    expect(words(merged[0])).toBe('I’m trying to love my neighbor;');
  });

  it('should merge a pickup that crosses a seam inside one measure', () => {
    // The fragment runs from m15 into m16, which are one measure written in two. It is still
    // an anacrusis -- how the engraving split the measure must not hide that.
    const pickup = run('1.2', null, 'I’m', 158, { end: 162, ecpEnd: 162 });
    const verse2 = run('1.2', null, 'trying to love my neighbor;', 23,
      { end: 103, ecp: 162, ecpEnd: 232 });

    expect(score._measureOf('m15')).toBe(score._measureOf('m16'));
    expect(score._scoreData.chordPositions[158].measureIndex)
      .toBe(score._scoreData.chordPositions[161].measureIndex);
    expect(score._mergePickupRuns([pickup, verse2], new Set()).length).toBe(1);
  });

  it('should leave an unlabelled fragment that spans more than one measure', () => {
    // A whole passage sung again isn't an anacrusis, however the run came to be split.
    // Example: "Gethsemane" (HHC), whose refrain is typed as a verse and so looks like
    // a same-line fragment — 13 measures of one.
    const fragment = run('1.1', null, 'Gethsemane! Jesus loves me,', 9,
      { end: 139, ecpEnd: 139 });
    const next = run('1.1', null, 'So He went willingly.', 49,
      { end: 86, ecp: 139, ecpEnd: 279 });

    expect(score._mergePickupRuns([fragment, next], new Set()).length).toBe(2);
  });

  it('should leave a one-measure fragment that isn’t sung immediately before the next', () => {
    const fragment = run('1.2', null, 'I’m', 151, { end: 152, ecpEnd: 152 });
    // Something else is sung in between, so this is no pickup into it
    const later = run('1.2', null, 'trying to love my neighbor;', 23,
      { end: 103, ecp: 160, ecpEnd: 232 });

    expect(score._mergePickupRuns([fragment, later], new Set()).length).toBe(2);
  });
});


// ============================================================
// _markHelpTextLyrics
// ============================================================
describe('_normalizeLyricElements() — help text', () => {
  let score;
  const parser = new DOMParser();

  /**
   * Minimal MEI: one staff per entry, each holding one note per syllable position.
   * `lines` maps a lyric line number to its syllables, which may carry attributes:
   * `{ text, attributes }`.
   */
  function buildMei(staves) {
    const staffXml = staves.map((lines, staffIndex) => {
      const lineNumbers = Object.keys(lines);
      const syllableCount = Math.max(...lineNumbers.map(n => lines[n].length));
      const notes = Array.from({ length: syllableCount }, (_, position) => {
        const verses = lineNumbers.map(lineNumber => {
          const syllable = lines[lineNumber][position];
          if (syllable == null) return '';
          const { text, attributes = '' } = typeof syllable === 'string'
            ? { text: syllable } : syllable;
          return `<verse n="${lineNumber}"><syl ${attributes}>${text}</syl></verse>`;
        }).join('');
        return `<note ch-melody="true">${verses}</note>`;
      }).join('');
      return `<staff n="${staffIndex + 1}"><layer>${notes}</layer></staff>`;
    }).join('');
    return parser.parseFromString(`<mei>${staffXml}</mei>`, 'text/xml');
  }

  const lineIsHelpText = (mei, n) =>
    [...mei.querySelectorAll(`verse[n="${n}"]`)].every(v => v.hasAttribute('ch-help-text'));
  /** Each lyric line's engraved number paired with the verse it was worked out to be, or
   *  null where the ranking passed it over -- which is what a help text line gets. */
  const verseNumbers = (mei) => [...new Map([...mei.querySelectorAll('verse')]
    .map(v => [v.getAttribute('n'),
      score._verseNumbersByLineNumber.get(Number.parseInt(v.getAttribute('n'))) ?? null]))];

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  it('should mark a wholly parenthesized lyric line as help text', () => {
    // Example: "(grah-see-ahs)" under "Gracias." in "Children All over the World"
    const mei = buildMei([{ 1: ['“Gra', 'cias.”'], 2: ['(grah', 'see-ahs)'] }]);
    score._normalizeLyricElements(mei);

    expect(lineIsHelpText(mei, 1)).toBe(false);
    expect(lineIsHelpText(mei, 2)).toBe(true);
  });

  it('should leave a parenthesized line alone when the staff sings nothing else', () => {
    const mei = buildMei([{ 1: ['(grah', 'see-ahs)'] }]);
    score._normalizeLyricElements(mei);

    expect(lineIsHelpText(mei, 1)).toBe(false);
  });

  it('should number the sung lines with the help lines counted out', () => {
    // "Feliz Cumpleaños": verse, pronunciation, verse, pronunciation, chorus
    const mei = buildMei([{
      1: ['“Fe', 'liz'], 2: ['(fay', 'lees)'], 3: ['They', 'say'],
      4: ['(mah', 'noo)'], 5: ['But', 'an'],
    }]);
    score._normalizeLyricElements(mei);

    expect(verseNumbers(mei)).toEqual([
      ['1', 1], ['2', null], ['3', 2], ['4', null], ['5', 3],
    ]);
  });

  it('should leave the verse number as engraved when there is no help text', () => {
    const mei = buildMei([{ 1: ['Heav'] }, { 2: ['Pray,'] }]);
    score._normalizeLyricElements(mei);

    expect(verseNumbers(mei)).toEqual([['1', 1], ['2', 2]]);
  });

  it('should mark a label elided onto a sung syllable, and keep its italics', () => {
    // "(Girls)" in "Love Is Spoken Here" is engraved italic, and the italics get carried
    // onto the word elided with it
    const mei = parser.parseFromString(
      '<mei><staff n="1"><layer>'
      + '<note ch-melody="true"><verse n="1"><label>1.</label>'
      + '<syl fontstyle="italic">(Girls)</syl><syl fontstyle="italic">I</syl></verse></note>'
      + '<note ch-melody="true"><verse n="1"><syl>see</syl></verse></note>'
      + '</layer></staff></mei>', 'text/xml');
    score._normalizeLyricElements(mei);

    const syls = [...mei.querySelectorAll('syl')];
    expect(syls.map(syl => syl.hasAttribute('ch-help-text'))).toEqual([true, false, false]);
    expect(syls.map(syl => syl.getAttribute('fontstyle'))).toEqual(['italic', null, null]);
    // The verse is still sung; only the label inside it isn't
    expect(mei.querySelector('verse').hasAttribute('ch-help-text')).toBe(false);
  });

  it('should leave a parenthesized verse marker alone', () => {
    // "(3.)" over a repeat's pickup names the verse it leads into ("A Child’s Prayer")
    const mei = parser.parseFromString(
      '<mei><staff n="1"><layer><note ch-melody="true"><verse n="1">'
      + '<syl>(3.)</syl><syl>Heav</syl></verse></note></layer></staff></mei>', 'text/xml');
    score._normalizeLyricElements(mei);

    expect(mei.querySelector('syl').hasAttribute('ch-help-text')).toBe(false);
  });
});


// ============================================================
// _stackedVerseLines
// ============================================================
describe('_stackedVerseLines()', () => {
  let score;
  const parser = new DOMParser();

  /** One melody note per chord position, each carrying the lyric lines named for it. */
  function loadMei(linesPerChordPosition) {
    const notes = linesPerChordPosition.map((lines, cp) => {
      const verses = lines.map(n => `<verse n="${n}" ch-lyric-line-id="1.${n}"><syl>la</syl></verse>`).join('');
      return `<note ch-melody="" ch-chord-position="${cp}">${verses}</note>`;
    }).join('');
    score._scoreData = {
      meiParsed: parser.parseFromString(
        `<mei><staff n="1"><layer n="1">${notes}</layer></staff></mei>`, 'text/xml'),
      numChordPositions: linesPerChordPosition.length,
    };
  }

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  it('should count the verses stacked on the same notes', () => {
    loadMei([[1, 2, 3], [1, 2, 3]]);
    expect(score._stackedVerseLines()).toEqual([1, 2, 3]);
  });

  it('should not count a refrain printed on its own line', () => {
    // "He's our bishop" sits alone under the verses and is sung on every pass
    loadMei([[1, 2], [1, 2], [3], [3]]);
    expect(score._stackedVerseLines()).toEqual([1, 2]);
  });

  it('should count nothing on a score with one lyric line', () => {
    loadMei([[1], [1]]);
    expect(score._stackedVerseLines()).toEqual([]);
  });

  it('should count two lines that say the same thing as two verses', () => {
    // "Go the Second Mile" is sung twice; that its MXL engraves verse 1's words on both
    // lines is a defect in the score, not a reason to play it once
    loadMei([[1, 2], [1, 2]]);
    expect(score._stackedVerseLines()).toEqual([1, 2]);
  });
});


// ============================================================
// _normalizeLyricVerseNumbers
// ============================================================
describe('_normalizeLyricElements() — verse numbers', () => {
  let score;
  const parser = new DOMParser();

  /** Minimal MEI: one melody note per lyric line, each with a first syllable. */
  function buildMei(firstSyllables) {
    const notes = firstSyllables.map((text, index) =>
      `<note ch-melody="true"><verse n="${index + 1}"><syl>${text}</syl></verse></note>`
    ).join('');
    return parser.parseFromString(`<mei>${notes}</mei>`, 'text/xml');
  }

  const firstSyl = (mei, n) => mei.querySelector(`verse[n="${n}"] syl`).textContent;
  const firstLabel = (mei, n) => mei.querySelector(`verse[n="${n}"] label`)?.textContent ?? null;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  it('should split a verse number engraved into the first syllable', () => {
    // Example: "Venid a Mí" (Spanish Hymns 61), which writes verse 1 as "1.Ve"
    const mei = buildMei(['1.Ve', '2.Bus']);
    score._normalizeLyricElements(mei);

    expect([firstLabel(mei, 1), firstLabel(mei, 2)]).toEqual(['1.', '2.']);
    expect([firstSyl(mei, 1), firstSyl(mei, 2)]).toEqual(['Ve', 'Bus']);
  });

  it('should leave a number that does not match its lyric line in the words', () => {
    const mei = buildMei(['7.Do']);
    score._normalizeLyricElements(mei);

    expect(firstLabel(mei, 1)).toBeNull();
    expect(firstSyl(mei, 1)).toBe('7.Do');
  });

  it('should split a number out of a line whose neighbour is already labelled', () => {
    // "Feliz Cumpleaños" writes verse 1 as "1.“Fe" but elides verse 2's "2." onto its own
    // first word, which Verovio reads as a label -- so one score does both
    const mei = parser.parseFromString(
      '<mei><staff n="1"><layer>'
      + '<note ch-melody="true"><verse n="1"><syl>1.“Fe</syl></verse></note>'
      + '<note ch-melody="true"><verse n="2"><label>2.</label><syl>They</syl></verse></note>'
      + '<note ch-melody="true"><verse n="3"><syl>But</syl></verse></note>'
      + '</layer></staff></mei>', 'text/xml');
    score._normalizeLyricElements(mei);

    expect([firstLabel(mei, 1), firstLabel(mei, 2), firstLabel(mei, 3)])
      .toEqual(['1.', '2.', null]);
    expect(firstSyl(mei, 1)).toBe('“Fe');
  });

  it('should leave the numbers alone when one appears after the verses', () => {
    const mei = buildMei(['1.Ve', 'Cho', '3.Bus']);
    score._normalizeLyricElements(mei);

    expect(firstLabel(mei, 1)).toBeNull();
    expect(firstSyl(mei, 1)).toBe('1.Ve');
  });

  it('should leave the lyrics alone when the score already labels its verses', () => {
    const mei = parser.parseFromString(
      '<mei><note ch-melody="true"><verse n="1"><label>1.</label><syl>2.Do</syl></verse></note></mei>',
      'text/xml'
    );
    score._normalizeLyricElements(mei);

    expect(firstSyl(mei, 1)).toBe('2.Do');
    expect(mei.querySelectorAll('verse label').length).toBe(1);
  });
});


// ============================================================
// _getInlineVerseNumbers
// ============================================================
describe('_getInlineVerseNumbers()', () => {
  let score;
  const parser = new DOMParser();

  /** Build a minimal MEI XML document with <verse> and <label> elements. */
  function buildMei(verses) {
    // verses: array of { n, labelText } or null for no-label verses
    const verseXml = verses.map(v => {
      const label = v.labelText != null ? `<label>${v.labelText}</label>` : '';
      return `<verse n="${v.n}" ch-lyric-line-id="1.${v.n}"><syl>la</syl>${label}</verse>`;
    }).join('');
    return parser.parseFromString(
      `<mei><note>${verseXml}</note></mei>`,
      'text/xml'
    );
  }

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  // ── Integration tests (full score load) ──

  it('should extract verse numbers from label elements (integration)', async () => {
    const integrationScore = new ChScore('#score-container');
    ChScore.prototype._drawScore = function() {};
    await integrationScore.load('musicxml', { scoreContent: sampleMusicXml });
    ChScore.prototype._drawScore = origDrawScore;

    const verseNumbers = integrationScore._getInlineVerseNumbers(integrationScore._scoreData.meiParsed);
    expect(verseNumbers.length).toBe(4);
    expect(verseNumbers).toEqual([1, 2, 3, 4]);
  });

  it('should return [1] for single-verse songs without labels (integration)', async () => {
    const abcContent = `X:1\nT:Test\nL:1/4\nM:4/4\nK:C\nw:la la\nCDEF|`;
    const integrationScore = new ChScore('#score-container');
    ChScore.prototype._drawScore = function() {};
    await integrationScore.load('abc', { scoreContent: abcContent });
    ChScore.prototype._drawScore = origDrawScore;

    const verseNumbers = integrationScore._getInlineVerseNumbers(integrationScore._scoreData.meiParsed);
    expect(verseNumbers).toEqual([1]);
  });

  // ── Unit tests (lightweight MEI snippets) ──

  it('should return [1] when no verse labels exist', () => {
    const mei = buildMei([{ n: 1, labelText: null }]);
    expect(score._getInlineVerseNumbers(mei)).toEqual([1]);
  });

  it('should return [1] when there are no verse elements at all', () => {
    const mei = parser.parseFromString('<mei><note></note></mei>', 'text/xml');
    expect(score._getInlineVerseNumbers(mei)).toEqual([1]);
  });

  it('should return [1, 2] for two sequential verses', () => {
    const mei = buildMei([
      { n: 1, labelText: '1' },
      { n: 2, labelText: '2' },
    ]);
    expect(score._getInlineVerseNumbers(mei)).toEqual([1, 2]);
  });

  it('should return [1, 2, 3] for three sequential verses', () => {
    const mei = buildMei([
      { n: 1, labelText: '1' },
      { n: 2, labelText: '2' },
      { n: 3, labelText: '3' },
    ]);
    expect(score._getInlineVerseNumbers(mei)).toEqual([1, 2, 3]);
  });

  it('should strip parentheses from label text like "(1)"', () => {
    const mei = buildMei([
      { n: 1, labelText: '(1)' },
      { n: 2, labelText: '(2)' },
    ]);
    expect(score._getInlineVerseNumbers(mei)).toEqual([1, 2]);
  });

  it('should strip periods from label text like "1."', () => {
    const mei = buildMei([
      { n: 1, labelText: '1.' },
      { n: 2, labelText: '2.' },
    ]);
    expect(score._getInlineVerseNumbers(mei)).toEqual([1, 2]);
  });

  it('should strip combined punctuation like "(1.)"', () => {
    const mei = buildMei([
      { n: 1, labelText: '(1.)' },
      { n: 2, labelText: '(2.)' },
    ]);
    expect(score._getInlineVerseNumbers(mei)).toEqual([1, 2]);
  });

  it('should handle whitespace around label text', () => {
    const mei = buildMei([
      { n: 1, labelText: '  1  ' },
      { n: 2, labelText: '  2  ' },
    ]);
    expect(score._getInlineVerseNumbers(mei)).toEqual([1, 2]);
  });

  it('should return [] when verse n attribute does not match label text', () => {
    const mei = buildMei([
      { n: 1, labelText: '1' },
      { n: 3, labelText: '2' },  // n=3 but label says 2
    ]);
    expect(score._getInlineVerseNumbers(mei)).toEqual([]);
  });

  it('should return [] when label text does not match expected counter', () => {
    const mei = buildMei([
      { n: 1, labelText: '1' },
      { n: 2, labelText: '5' },  // label says 5, counter expects 2
    ]);
    expect(score._getInlineVerseNumbers(mei)).toEqual([]);
  });

  it('should return [] when labels start at 2 instead of 1', () => {
    const mei = buildMei([
      { n: 2, labelText: '2' },
    ]);
    expect(score._getInlineVerseNumbers(mei)).toEqual([]);
  });

  it('should return [] when n and label are consistent but skip a number', () => {
    const mei = buildMei([
      { n: 1, labelText: '1' },
      { n: 3, labelText: '3' },  // skips 2; counter expects 2
    ]);
    expect(score._getInlineVerseNumbers(mei)).toEqual([]);
  });

  it('should stop collecting and return [] on first mismatch in a longer sequence', () => {
    const mei = buildMei([
      { n: 1, labelText: '1' },
      { n: 2, labelText: '2' },
      { n: 3, labelText: '99' },  // mismatch
      { n: 4, labelText: '4' },
    ]);
    expect(score._getInlineVerseNumbers(mei)).toEqual([]);
  });

  it('should ignore pickup labels that announce a verse already counted', () => {
    // Example: "Were You There" (HHC). Each verse begins on a pickup note before
    // the repeat, labeled with the next verse's number, so that label sits on the
    // previous verse's lyric line.
    const mei = buildMei([
      { n: 1, labelText: '1.' },
      { n: 2, labelText: '(2.' },
      { n: 3, labelText: '(3.' },
      { n: 1, labelText: '2.' },  // pickup into verse 2, engraved on lyric line 1
      { n: 2, labelText: '3.' },
    ]);
    expect(score._getInlineVerseNumbers(mei)).toEqual([1, 2, 3]);
  });
});

// ============================================================
// _walkSungChordPositions
// ============================================================
describe('_walkSungChordPositions()', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  /** Collect the walk into plain tuples for readable assertions. */
  function walk(ranges, options) {
    return Array.from(score._walkSungChordPositions(ranges, options))
      .map(entry => [entry.chordPosition, entry.expandedChordPosition, entry.passNumber]);
  }

  it('should number chord positions sequentially across ranges', () => {
    expect(walk([{ start: 0, end: 3 }, { start: 10, end: 12 }])).toEqual([
      [0, 0, 1], [1, 1, 1], [2, 2, 1],
      [10, 3, 1], [11, 4, 1],
    ]);
  });

  it('should start numbering at ecpStart', () => {
    expect(walk([{ start: 5, end: 7 }], { ecpStart: 100 })).toEqual([
      [5, 100, 1], [6, 101, 1],
    ]);
  });

  it('should give a repeated chord position a new number and the next pass count', () => {
    // The same range twice, as a repeat renders it
    expect(walk([{ start: 0, end: 2 }, { start: 0, end: 2 }])).toEqual([
      [0, 0, 1], [1, 1, 1],
      [0, 2, 2], [1, 3, 2],
    ]);
  });

  it('should number a countPass:false range without advancing the pass count', () => {
    // An introduction is usually an excerpt of the song's own opening; counting it would
    // make the verse that reuses those positions look like a second pass
    expect(walk([{ start: 0, end: 2, countPass: false }, { start: 0, end: 2 }])).toEqual([
      [0, 0, 0], [1, 1, 0],
      [0, 2, 1], [1, 3, 1],
    ]);
  });

  it('should yield nothing for empty or backwards ranges', () => {
    expect(walk([{ start: 4, end: 4 }, { start: 9, end: 2 }])).toEqual([]);
  });

  it('should hand back the caller own range object on every entry', () => {
    const range = { start: 0, end: 2, sectionInfo: { sectionId: 'verse-1' } };
    const entries = Array.from(score._walkSungChordPositions([range]));
    expect(entries.map(entry => entry.range)).toEqual([range, range]);
    expect(entries.map(entry => entry.chordPosition)).toEqual([0, 1]);
  });
});

// ============================================================
// _measureSplitTstamps — where a <measure> may be divided for wrapping
// ============================================================

describe('_measureSplitTstamps()', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  // One 4/4 measure of four quarter-note chords, every one a candidate split point. `extra` is
  // written into the measure after the staff; `syllables` puts a verse on each chord.
  function measureWith(extra = '', syllables = null) {
    const chords = [1, 2, 3, 4].map(beat => {
      const verse = syllables?.[beat - 1]
        ? `<verse n="1"><syl wordpos="${syllables[beat - 1]}">x</syl></verse>` : '';
      return `<chord xml:id="c${beat}" dur="4"><note xml:id="n${beat}" pname="c" oct="4"/>`
        + `<note pname="e" oct="4"/>${verse}</chord>`;
    }).join('');
    const mei = `<mei xmlns="http://www.music-encoding.org/ns/mei"><music><body><mdiv><score>`
      + `<section><measure xml:id="m1"><staff n="1"><layer n="1">${chords}</layer></staff>`
      + `${extra}</measure></section></score></mdiv></body></music></mei>`;
    return new DOMParser().parseFromString(mei, 'text/xml').querySelector('measure');
  }

  it('should split at every beat where nothing objects', () => {
    expect(score._measureSplitTstamps(measureWith(), [4, 4])).toEqual([2, 3, 4]);
  });

  it('should not split inside a slur attached to a note of a chord', () => {
    const measure = measureWith('<slur xml:id="s1" startid="#n1" endid="#n3"/>');
    expect(score._measureSplitTstamps(measure, [4, 4])).toEqual([4]);
  });

  it('should not split inside a hairpin written with @tstamp2', () => {
    const measure = measureWith('<hairpin xml:id="h1" tstamp="1" tstamp2="0m+3" form="cres"/>');
    // Open before beat 3, so a split on beat 3 is where it ends
    expect(score._measureSplitTstamps(measure, [4, 4])).toEqual([3, 4]);
  });

  it('should not split after a spanner that ends in a later measure', () => {
    const measure = measureWith('<hairpin xml:id="h1" tstamp="2" tstamp2="1m+2" form="cres"/>');
    expect(score._measureSplitTstamps(measure, [4, 4])).toEqual([2]);
  });

  it('should not split before a spanner from an earlier measure ends', () => {
    const measure = measureWith();
    const hairpin = measure.ownerDocument.createElement('hairpin');
    const endEvent = measure.querySelector('[*|id="n2"]');
    expect(score._measureSplitTstamps(measure, [4, 4], [{ spanner: hairpin, endEvent }]))
      .toEqual([3, 4]);
    expect(score._measureSplitTstamps(measure, [4, 4], [{ spanner: hairpin, openUntil: Infinity }]))
      .toEqual([]);
  });

  it('should cross a slur, a tie or a word only when relaxed', () => {
    const slurred = measureWith('<slur xml:id="s1" startid="#n1" endid="#n4"/>');
    expect(score._measureSplitTstamps(slurred, [4, 4], [], true)).toEqual([2, 3, 4]);
    const tie = measureWith().ownerDocument.createElement('tie');
    const endEvent = slurred.querySelector('[*|id="n3"]');
    expect(score._measureSplitTstamps(slurred, [4, 4], [{ spanner: tie, endEvent }], true))
      .toEqual([2, 3, 4]);
    const inWord = measureWith('', ['i', 'm', 'm', 't']);
    expect(score._measureSplitTstamps(inWord, [4, 4])).toEqual([]);
    expect(score._measureSplitTstamps(inWord, [4, 4], [], true)).toEqual([2, 3, 4]);
  });

  it('should cross a hairpin only when relaxed', () => {
    const measure = measureWith('<hairpin xml:id="h1" tstamp="1" tstamp2="0m+3" form="cres"/>');
    expect(score._measureSplitTstamps(measure, [4, 4])).toEqual([3, 4]);
    expect(score._measureSplitTstamps(measure, [4, 4], [], true)).toEqual([2, 3, 4]);
  });

  it('should never split inside a beam, even when relaxed', () => {
    const measure = measureWith();
    const layer = measure.querySelector('layer');
    const beam = measure.ownerDocument.createElement('beam');
    layer.insertBefore(beam, layer.firstElementChild);
    // Beam the first two chords together
    beam.append(measure.querySelector('[*|id="c1"]'), measure.querySelector('[*|id="c2"]'));
    expect(score._measureSplitTstamps(measure, [4, 4], [], true)).toEqual([3, 4]);
  });

  it('should count a tuplet by the time it fills, not its written notes', () => {
    // Beat 2 is an eighth-note triplet on the lower staff, three eighths in the time of two:
    // it fills one beat, so beats 3 and 4 still line up with the quarters above it
    const doc = new DOMParser().parseFromString(
      '<mei xmlns="http://www.music-encoding.org/ns/mei"><measure xml:id="m1">'
      + '<staff n="1"><layer n="1">'
      + '<note dur="4"/><note dur="4"/><note dur="4"/><note dur="4"/></layer></staff>'
      + '<staff n="2"><layer n="1"><note dur="4"/>'
      + '<beam><tuplet num="3" numbase="2"><note dur="8"/><note dur="8"/><note dur="8"/></tuplet></beam>'
      + '<note dur="4"/><note dur="4"/></layer></staff></measure></mei>', 'text/xml');
    expect(score._measureSplitTstamps(doc.querySelector('measure'), [4, 4])).toEqual([2, 3, 4]);
  });

  it('should count a grace note as taking no time', () => {
    const doc = measureWith().ownerDocument;
    const grace = doc.createElement('note');
    grace.setAttribute('grace', 'acc');
    grace.setAttribute('dur', '8');
    const measure = measureWith();
    const secondChord = measure.querySelector('[*|id="c2"]');
    secondChord.before(grace);
    // Still on beats 2, 3 and 4 -- the grace note leads into beat 2 rather than filling time
    expect(score._measureSplitTstamps(measure, [4, 4])).toEqual([2, 3, 4]);
  });

  it('should not split before a syllable that carries on a word from an earlier measure', () => {
    // The word begins before this measure, so its last syllable on beat 3 has nothing here
    // before it to say so -- only its own @wordpos does
    const measure = measureWith('', [null, null, 't', 's']);
    expect(score._measureSplitTstamps(measure, [4, 4])).toEqual([4]);
  });
});

// ============================================================
// _splitMeasure — which one point a measure is split at
// ============================================================

describe('_splitMeasure()', () => {
  let score, split;

  // One 4/4 measure written in one sub-measure, whose safe points are `safeTstamps` -- or,
  // given a function, what it returns for a clean reading and a relaxed one
  function splitWith(safeTstamps, qstamps) {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
    const meiParsed = new DOMParser().parseFromString(
      '<mei xmlns="http://www.music-encoding.org/ns/mei"><measure xml:id="a"/></mei>', 'text/xml');
    const element = meiParsed.querySelector('measure');
    score._scoreData = {
      meiParsed: meiParsed,
      subMeasuresById: {
        a: { subMeasureId: 'a', timeSignature: [4, 4], startQ: 0, endQ: 4, durationQ: 4 },
      },
    };
    split = null;
    score._measureSplitTstamps = (element, meter, incoming, relaxed) =>
      (typeof safeTstamps === 'function' ? safeTstamps(relaxed) : safeTstamps);
    score._splitSubMeasure = (measureElement, splitTstamp) => {
      split = splitTstamp;
      const piece = meiParsed.createElement('measure');
      piece.setAttribute('xml:id', 'a-split1');
      return piece;
    };
    const measure = { startQ: 0, endQ: 4, durationQ: 4, subMeasureIds: ['a'] };
    score._splitMeasure(measure, new Map([['a', element]]), qstamps, new Map());
    return measure;
  }

  it('should split once, at the safe point nearest the middle', () => {
    // Beats 2, 2.5 and 4 are safe. The middle is beat 3: beat 2.5 is half a beat short of
    // it, beats 2 and 4 a whole beat either side
    const measure = splitWith([2, 2.5, 4], [0, 0.5, 1, 1.5, 2, 3, 4]);
    expect(split).toBe(2.5);
    expect(measure.subMeasureIds).toEqual(['a', 'a-split1']);
    expect(score._scoreData.subMeasuresById['a-split1']).toMatchObject(
      { splitFrom: 'a', startQ: 1.5, endQ: 4, durationQ: 2.5 });
    expect(score._scoreData.subMeasuresById.a).toMatchObject({ endQ: 1.5, durationQ: 1.5 });
  });

  it('should leave a measure of four chord positions or fewer whole', () => {
    const measure = splitWith([2, 3, 4], [0, 1, 2, 3, 4]);
    expect(split).toBeNull();
    expect(measure.subMeasureIds).toEqual(['a']);
  });

  it('should cross a slur, tie or word to split a long measure near its middle', () => {
    // Seven chord positions; the only clean point is beat 4½, outside the middle half (beats
    // 2 to 4), so the relaxed point on beat 3 -- the middle itself -- is taken instead
    const qstamps = [0, 0.5, 1, 1.5, 2, 2.5, 3, 4];
    const measure = splitWith((relaxed) => relaxed ? [2, 3, 4.5] : [4.5], qstamps);
    expect(split).toBe(3);
    expect(measure.subMeasureIds).toEqual(['a', 'a-split1']);
  });

  it('should keep to clean points in a measure of six chord positions or fewer', () => {
    splitWith((relaxed) => relaxed ? [2, 3, 4.5] : [4.5], [0, 0.5, 1, 1.5, 2, 3, 4]);
    expect(split).toBe(4.5);
  });

  it('should leave a measure whole when nothing in it is safe to split at', () => {
    splitWith([], [0, 0.5, 1, 1.5, 2, 3, 4]);
    expect(split).toBeNull();
  });
});

// ============================================================
// _finalizeMeasures — a hairpin's @tstamp2 kept on the same beat when a split crosses it
// ============================================================

describe('_finalizeMeasures() hairpin @tstamp2', () => {
  // Two full 4/4 measures, m1 and m2, holding `hairpin`. `splitAt` names the measure to split
  // and where, standing in for _splitMeasure so only the rewrite is under test.
  function finalize(hairpin, splitAt) {
    document.body.innerHTML = '<div id="score-container"></div>';
    const score = new ChScore('#score-container');
    const meiParsed = new DOMParser().parseFromString(
      '<mei xmlns="http://www.music-encoding.org/ns/mei"><section>'
      + `<measure xml:id="m1">${hairpin}</measure><measure xml:id="m2"/>`
      + '</section></mei>', 'text/xml');
    const record = (id, startQ) => ({
      subMeasureId: id, timeSignature: [4, 4], rightBarLine: 'single',
      startQ: startQ, endQ: startQ + 4, durationQ: 4, firstChordPosition: null,
    });
    score._scoreData = {
      meiParsed: meiParsed,
      subMeasuresById: { m1: record('m1', 0), m2: record('m2', 4) },
    };
    const elementsById = new Map(Array.from(meiParsed.querySelectorAll('[*|id]'))
      .map(element => [element.getAttribute('xml:id'), element]));
    score._splitMeasure = (measure) => {
      const id = measure.subMeasureIds[0];
      if (id !== splitAt.id) return null;
      const element = elementsById.get(id);
      const piece = meiParsed.createElement('measure');
      piece.setAttribute('xml:id', `${id}-split1`);
      element.after(piece);
      return { element: element, piece: piece, tstamp: splitAt.tstamp };
    };
    score._finalizeMeasures(elementsById, [0, 8]);
    return meiParsed.querySelector('hairpin').getAttribute('tstamp2');
  }

  it('should move the end into the piece when the split falls inside the hairpin', () => {
    // Beat 4 of m1 is beat 2 of the piece cut off m1 at beat 3
    expect(finalize('<hairpin tstamp="1" tstamp2="0m+4"/>', { id: 'm1', tstamp: 3 }))
      .toBe('1m+2');
  });

  it('should count the extra <measure> a split adds before the end', () => {
    // m2 is now two <measure> elements on, and beat 3 of it is beat 2 of its piece
    expect(finalize('<hairpin tstamp="1" tstamp2="1m+3"/>', { id: 'm2', tstamp: 2 }))
      .toBe('2m+2');
  });

  it('should leave an end before the split point where it was', () => {
    expect(finalize('<hairpin tstamp="1" tstamp2="1m+2"/>', { id: 'm2', tstamp: 3 }))
      .toBe('1m+2');
  });
});

// ============================================================
// _renumberMeasures — barlines where the pieces of one measure meet
// ============================================================

describe('_renumberMeasures() barlines', () => {
  // `pieces` lists [id, measureIndex, subMeasureIndex, @right] in document order
  function renumber(pieces) {
    document.body.innerHTML = '<div id="score-container"></div>';
    const score = new ChScore('#score-container');
    const measures = pieces.map(([id, , , right]) =>
      `<measure xml:id="${id}"${right ? ` right="${right}"` : ''}/>`).join('');
    const meiParsed = new DOMParser().parseFromString(
      `<mei xmlns="http://www.music-encoding.org/ns/mei"><section>${measures}</section></mei>`,
      'text/xml');
    score._scoreData = { subMeasuresById: Object.fromEntries(pieces.map(([id, mi, smi]) => [id, {
      subMeasureId: id, measureIndex: mi, subMeasureIndex: smi,
      timeSignature: [4, 4], durationQ: 2,
    }])) };
    score._renumberMeasures(meiParsed);
    return Object.fromEntries(Array.from(meiParsed.querySelectorAll('measure'))
      .map(element => [element.getAttribute('xml:id'), element.getAttribute('right')]));
  }

  it('should hide a plain barline between two pieces of one measure', () => {
    const rights = renumber([['a', 0, 0, null], ['b', 0, 1, null], ['c', 1, 0, 'single'],
      ['d', 1, 1, null]]);
    expect(rights.a).toBe('invis');
    expect(rights.c).toBe('invis');
  });

  it('should keep a barline that means something, and one between two measures', () => {
    const rights = renumber([['a', 0, 0, 'rptend'], ['b', 0, 1, null], ['c', 1, 0, 'single'],
      ['d', 2, 0, null]]);
    expect(rights.a).toBe('rptend');
    // b and c belong to different measures, as do c and d
    expect(rights.b).toBeNull();
    expect(rights.c).toBe('single');
  });
});

// ============================================================
// _measuresFrom — which sub-measures are written as one measure
// ============================================================

describe('_measuresFrom() grouping', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  // Sub-measures as [durationQ, timeSignature, rightBarLine], one after another from the score's
  // start; `details` returns each measure's type and number rather than its sub-measures
  function group(subMeasures, details = false) {
    let startQ = 0;
    const records = subMeasures.map(([durationQ, timeSignature, rightBarLine], index) => {
      const record = {
        subMeasureId: `s${index}`, timeSignature: timeSignature,
        rightBarLine: rightBarLine ?? 'single',
        startQ: startQ, endQ: startQ + durationQ, durationQ: durationQ, firstChordPosition: index,
      };
      startQ += durationQ;
      return record;
    });
    return score._measuresFrom(records).map(measure => (details
      ? `${measure.measureNumber}:${measure.measureType}` : measure.subMeasureIds));
  }

  it('should join a measure written in two halves', () => {
    // A 3/4 measure closing a section after two beats, picked up after it for its third
    expect(group([[3, [3, 4]], [2, [3, 4]], [1, [3, 4]], [3, [3, 4]]]))
      .toEqual([['s0'], ['s1', 's2'], ['s3']]);
  });

  it('should not add to a measure that is already full', () => {
    // "Before Thee, Lord, I Bow My Head": a full 6/4 measure and three beats after it are two
    // measures, not one of nine beats
    expect(group([[6, [6, 4]], [6, [6, 4]], [3, [6, 4]], [6, [6, 4]]]))
      .toEqual([['s0'], ['s1'], ['s2'], ['s3']]);
  });

  it('should not join sub-measures written in different meters', () => {
    // "An Angel from on High": a 6/8 section ends short of its measure, and the 4/4 section
    // after it opens on a one-beat pickup
    expect(group([[3, [6, 8]], [2.5, [6, 8]], [1, [4, 4]], [4, [4, 4]]]))
      .toEqual([['s0'], ['s1'], ['s2'], ['s3']]);
  });

  it('should tell a pickdown closing a section from a pickup opening the next', () => {
    // "An Angel from on High": the 6/8 verse ends two and a half beats into a measure, at a
    // double barline, and the 4/4 chorus opens on a one-beat pickup. Neither is a full measure,
    // and only the score's own opening pickup is numbered 0.
    expect(group([[3, [6, 8]], [2.5, [6, 8], 'dbl'], [1, [4, 4]], [4, [4, 4]]], true))
      .toEqual(['1:full', '2:partial-pickdown', '3:partial-pickup', '4:full']);
    // "Hum Your Favorite Hymn": a full measure closes a section, and the next opens on a pickup
    // with nothing short before it to complete
    expect(group([[1, [3, 4]], [3, [3, 4]], [3, [3, 4], 'dbl'], [1, [3, 4]], [3, [3, 4]],
      [2, [3, 4]]], true))
      .toEqual(['0:partial-pickup', '1:full', '2:full', '3:partial-pickup', '4:full',
        '5:partial-pickdown']);
  });
});


// ============================================================
// _optimizeMusicXml — directions as Verovio draws them
// ============================================================
describe('_optimizeMusicXml() — directions', () => {
  let score;

  beforeAll(() => {
    document.body.innerHTML = '<div id="score-container"></div>';
    score = new ChScore('#score-container');
  });

  const note = '<note default-x="20"><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><type>quarter</type></note>';
  const scoreXml = (...parts) => '<score-partwise><part id="P1"><measure number="1">'
    + '<attributes><divisions>4</divisions><time><beats>6</beats><beat-type>8</beat-type></time></attributes>'
    + parts.join('') + '</measure></part></score-partwise>';
  const parse = musicXml => new DOMParser().parseFromString(musicXml, 'text/xml');

  it('should take a direction\'s justify as its halign', () => {
    const musicXml = scoreXml(note, '<direction><direction-type><words justify="right" default-x="207">D.S. al Coda</words></direction-type></direction>');
    expect(parse(score._optimizeMusicXml(musicXml)).querySelector('words').getAttribute('halign')).toBe('right');
  });

  it('should set a segno on its barline a beat back', () => {
    const musicXml = scoreXml('<direction><direction-type><segno default-x="-4"/></direction-type><sound segno="11"/></direction>', note);
    const direction = parse(score._optimizeMusicXml(musicXml)).querySelector('direction');
    // A 6/8 beat (an eighth) in divisions of 4 to the quarter: 2
    expect(direction.querySelector('offset').textContent).toBe('-2');
    expect([...direction.children].map(child => child.localName)).toEqual(['direction-type', 'offset', 'sound']);
  });

  it('should leave a segno set over a note past the barline', () => {
    const musicXml = scoreXml('<direction><direction-type><segno default-x="40"/></direction-type></direction>', note);
    expect(score._optimizeMusicXml(musicXml)).toBe(musicXml);
  });

  it('should keep one non-breaking space where words meet another piece, and no xml:space', () => {
    const musicXml = scoreXml('<direction><direction-type><words xml:space="preserve">to Coda   </words></direction-type>'
      + '<direction-type><coda/></direction-type></direction>', note);
    const words = parse(score._optimizeMusicXml(musicXml)).querySelector('words');
    expect(words.textContent).toBe('to Coda\u00A0');
    expect(words.hasAttribute('xml:space')).toBe(false);
  });

  it('should trim words alone in their direction, and drop their xml:space', () => {
    const musicXml = scoreXml('<direction><direction-type><words xml:space="preserve">  rit.  </words></direction-type></direction>', note);
    const words = parse(score._optimizeMusicXml(musicXml)).querySelector('words');
    expect(words.textContent).toBe('rit.');
    expect(words.hasAttribute('xml:space')).toBe(false);
  });

  it('should put words after a metronome mark in its reading', () => {
    const musicXml = scoreXml('<direction><direction-type><metronome><beat-unit>quarter</beat-unit><beat-unit-dot/>'
      + '<per-minute>42–48</per-minute></metronome></direction-type><direction-type><words>Conduct in 2</words></direction-type>'
      + '<sound tempo="63"/></direction>', note);
    const direction = parse(score._optimizeMusicXml(musicXml)).querySelector('direction');
    expect(direction.querySelector('per-minute').textContent).toBe('42–48  Conduct in 2');
    expect(direction.querySelector('words')).toBeNull();
  });

  it('should write a swing figure in the mark\'s reading, with its playback', () => {
    // As Finale writes This Little Light of Mine (HHC 1028)
    const musicXml = scoreXml('<direction><direction-type><metronome><beat-unit>half</beat-unit><per-minute>63–76</per-minute></metronome></direction-type>'
      + '<direction-type><symbol>metNoteQuarterUp</symbol><symbol>textBlackNoteFrac8thLongStem</symbol><words> = </words>'
      + '<symbol>metNoteQuarterUp</symbol><words> triplet</words><symbol>metNote8thUp</symbol><words>   Conduct in 2</words></direction-type>'
      + '<sound tempo="152"/></direction>', note);
    const direction = parse(score._optimizeMusicXml(musicXml)).querySelector('direction');
    expect(direction.querySelector('per-minute').textContent).toBe('63–76 (♫ = ♩³♪)  Conduct in 2');
    expect(direction.querySelector('symbol')).toBeNull();
    expect(direction.querySelector('sound swing first').textContent).toBe('2');
    expect(direction.querySelector('sound').getAttribute('tempo')).toBe('152');
  });

  it('should write a direction doubled in one place once', () => {
    // As Finale writes This Little Light of Mine (HHC 1028): its tempo mark twice, before the first note
    const tempo = '<direction placement="above"><direction-type><metronome><beat-unit>half</beat-unit><per-minute>63–76</per-minute></metronome></direction-type></direction>';
    const twice = parse(score._optimizeMusicXml(scoreXml(tempo, tempo, note)));
    expect(twice.querySelectorAll('direction').length).toBe(1);
    // The same mark again after a note is another mark
    const apart = parse(score._optimizeMusicXml(scoreXml(tempo, note, tempo, note)));
    expect(apart.querySelectorAll('direction').length).toBe(2);
  });

  it('should write a swing figure of <metronome-note>s in the mark\'s reading', () => {
    // As resource-parser writes This Little Light of Mine (HHC 1028): the mark, its figure, its words, in printed order
    const tuplet = type => `<metronome-tuplet type="${type}" bracket="yes"><actual-notes>3</actual-notes><normal-notes>2</normal-notes><normal-type>eighth</normal-type></metronome-tuplet>`;
    const figure = '<metronome><metronome-note><metronome-type>eighth</metronome-type><metronome-beam number="1">begin</metronome-beam></metronome-note>'
      + '<metronome-note><metronome-type>eighth</metronome-type><metronome-beam number="1">end</metronome-beam></metronome-note>'
      + '<metronome-relation>equals</metronome-relation>'
      + `<metronome-note><metronome-type>quarter</metronome-type>${tuplet('start')}</metronome-note>`
      + `<metronome-note><metronome-type>eighth</metronome-type>${tuplet('stop')}</metronome-note></metronome>`;
    const musicXml = scoreXml('<direction><direction-type><metronome><beat-unit>half</beat-unit><per-minute>63–76</per-minute></metronome></direction-type>'
      + `<direction-type>${figure}</direction-type><direction-type><words>\u00A0Conduct in 2</words></direction-type>`
      + '<sound tempo="126"><swing><first>2</first><second>1</second><swing-type>eighth</swing-type></swing></sound></direction>', note);
    const direction = parse(score._optimizeMusicXml(musicXml)).querySelector('direction');
    expect(direction.querySelector('per-minute').textContent).toBe('63–76 (♫ = ♩³♪)  Conduct in 2');
    expect(direction.querySelector('metronome-note')).toBeNull();
    expect(direction.querySelector('words')).toBeNull();
    expect(direction.querySelectorAll('sound swing').length).toBe(1);
    // A figure with no mark: its words
    const alone = parse(score._optimizeMusicXml(scoreXml(`<direction><direction-type>${figure.replace('<metronome>', '<metronome default-x="40">')}</direction-type></direction>`, note)));
    expect(alone.querySelector('words').textContent).toBe('♫ = ♩³♪');
    expect(alone.querySelector('words').getAttribute('default-x')).toBe('40');
  });

  it('should make a dynamic written as a symbol among words a dynamic', () => {
    // As Finale writes Prelude in F (CSB 298): "(" mp "second time" ")"
    const musicXml = scoreXml('<direction><direction-type><words>(</words><symbol>dynamicMP</symbol><words>   </words>'
      + '<words>second time</words><words>)</words></direction-type></direction>', note);
    const direction = parse(score._optimizeMusicXml(musicXml)).querySelector('direction');
    const pieces = [...direction.querySelectorAll('direction-type > *')];
    expect(pieces.map(piece => piece.localName)).toEqual(['words', 'dynamics', 'words', 'words']);
    expect(direction.querySelector('dynamics > mp')).not.toBeNull();
    expect(pieces[2].textContent).toBe('\u00A0second time');
    // No space inside the parentheses
    expect(pieces[0].textContent).toBe('(');
    expect(pieces[3].textContent).toBe(')');
  });
});
