/**
 * Tests: text block types a MusicXML file names in its <credit-type> (resource-parser's: title,
 * supertitle, subtitle, number, attribution, footnote, stanza), and the guess for the rest.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import './setup.js';
import { initChScore, setupStandardHooks } from './helpers.js';

let ChScore, origDrawScore;

beforeAll(async () => {
  ({ ChScore, origDrawScore } = await initChScore());
});

setupStandardHooks();

const credit = (type, text, attributes = '') => `<credit page="1">${type ? `<credit-type>${type}</credit-type>` : ''}` +
  `<credit-words ${attributes}>${text}</credit-words></credit>`;
const musicXml = credits => `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  ${credits.join('\n  ')}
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

describe('Text block types from <credit-type>', { timeout: 30000 }, () => {
  const load = async credits => {
    document.body.innerHTML = '<div id="score-container"></div>';
    ChScore.prototype._drawScore = function() {};
    const score = new ChScore('#score-container');
    await score.load('musicxml', { scoreContent: musicXml(credits) });
    return Object.fromEntries(score._scoreData.scoreMetadata.textBlocks.map(block => [block.text.trim(), block.type]));
  };

  afterAll(() => { ChScore.prototype._drawScore = origDrawScore; });

  it('should take the types a file names', async () => {
    const types = await load([
      credit('supertitle', 'Optional Duet', 'default-x="600" default-y="1500" justify="center" font-size="10"'),
      credit('title', 'Redeemer of Israel', 'default-x="600" default-y="1450" justify="center" font-size="16"'),
      credit('number', '6', 'default-x="1100" default-y="1450" font-size="16"'),
      credit('subtitle', 'Exodus 13:21–22', 'default-x="600" default-y="1400" justify="center" font-size="8"'),
      // A larger centred heading the file calls a footnote is not taken for the title
      credit('footnote', 'Sing with joy', 'default-x="600" default-y="300" justify="center" font-size="20"'),
    ]);
    expect(types).toMatchObject({ 'Optional Duet': 'supertitle', 'Redeemer of Israel': 'title', '6': 'number',
      'Exodus 13:21–22': 'subtitle', 'Sing with joy': 'footnote' });
  });

  it('should read MusicXML\'s "page number", and guess past its other types', async () => {
    const types = await load([
      credit('page number', '12', 'default-x="1100" default-y="100"'),
      // Engravers use MusicXML's other types loosely: a footnote typed "rights"
      credit('rights', '*Alternate text for a special day.', 'default-x="100" default-y="200"'),
    ]);
    expect(types).toMatchObject({ '12': 'number', '*Alternate text for a special day.': 'footnote' });
  });

  it('should still guess the types of credits that name none', async () => {
    const types = await load([
      credit(null, 'Redeemer of Israel', 'default-x="600" default-y="1450" justify="center" font-size="16"'),
      credit(null, '6', 'default-x="1100" default-y="1450" font-size="16"'),
      credit(null, 'Music: Freeman Lewis', 'default-x="100" default-y="200"'),
    ]);
    expect(types).toMatchObject({ 'Redeemer of Israel': 'title', '6': 'number', 'Music: Freeman Lewis': 'attribution' });
  });

  it('should guess an untyped credit beside typed ones', async () => {
    const types = await load([
      credit('title', 'Redeemer of Israel', 'default-x="600" default-y="1450" justify="center" font-size="16"'),
      credit(null, 'Music: Freeman Lewis', 'default-x="100" default-y="200"'),
    ]);
    expect(types).toMatchObject({ 'Redeemer of Israel': 'title', 'Music: Freeman Lewis': 'attribution' });
  });

  it('should guess the headings around a typed title, as Finale types only its title', async () => {
    const types = await load([
      credit(null, 'Optional Duet', 'default-x="600" default-y="1500" justify="center" font-size="10"'),
      credit('title', 'Redeemer of Israel', 'default-x="600" default-y="1450" justify="center" font-size="16"'),
      credit(null, 'Exodus 13:21–22', 'default-x="600" default-y="1400" justify="center" font-size="8"'),
    ]);
    expect(types).toMatchObject({ 'Optional Duet': 'supertitle', 'Redeemer of Israel': 'title', 'Exodus 13:21–22': 'subtitle' });
  });
});
