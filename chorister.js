/**
 * Chorister.js
 * https://github.com/samuelbradshaw/chorister-js
 */

'use strict';

/********************** ChScore Initialization **********************/

function ChScore(containerSelector) {
  this._containerSelector = containerSelector;
  this._scoreData = null;
  this._currentOptions = null;
  this._vrvToolkit = null;

  this._container = document.querySelector(this._containerSelector);
  if (!this._container) {
    console.error(`Couldn't find a valid score container that matches "${this._containerSelector}".`);
    return false;
  }

  // Remove the previous score if the container already has one
  if (this._container.score) this._container.score.removeScore();

  // Load CSS styles and event listeners
  this._loadStyles();
  this._loadEventListeners();

  // Register ChScore instance
  this._container.score = this;
}

ChScore.prototype._loadStyles = function () {
  this._stylesheets = {};
  const generalStylesheet = this._addStylesheet('general');
  generalStylesheet.replaceSync(`
    /* SVG score styles */
    g.placeholder {
      /* Hide placeholder circles, which were added in Verovio 6.4.0 (https://github.com/rism-digital/verovio/pull/4484). Verovio hides them by default, but we strip out Verovio's default CSS. */
      visibility: hidden;
    }

    /* Shape styles */
    .ch-staff-label, .ch-lyric-line-label, .ch-measure-label, .ch-beat-label, .ch-chord-position-label {
      opacity: 1;
    }
    .ch-system-rect, .ch-measure-rect, .ch-staff-rect,
    .ch-chord-position-line, .ch-chord-position-rect,
    .ch-note-circle, .ch-lyric-rect {
      opacity: 0;
    }

    /* Layout styles */
    [data-ch-layout] {
      /* Disable default pinch to zoom on the score container so it can be handled by JavaScript */
      touch-action: pan-x pan-y;
    }
    [data-ch-page] {
      font-size: calc(0.025em * var(--ch-scale, 40));
    }
    [data-ch-layout="horizontal-scroll"] [data-ch-svg] {
      overflow: scroll hidden;
    }
    [data-ch-layout="paginated"] {
      overflow: scroll hidden;
      scroll-snap-type: x mandatory;
      display: flex;
      column-gap: 0.8em;
    }
    [data-ch-layout="paginated"] [data-ch-page] {
      flex: 0 0 auto;
      width: 100%;
      height: 100%;
      scroll-snap-align: start;
      scroll-snap-stop: always;
    }

    /* Print styles */
    [data-ch-layout="print"] [data-ch-page] {
      display: block;
      margin-inline: auto;
      width: 172mm;
      font-size: inherit;
    }
    [data-ch-layout="print"] svg.definition-scale {
      color: black !important;
      fill: black !important;
      stroke: black !important;
    }
    [data-ch-layout="print"] g.ch-shapes > *:not(.ch-staff-label, .ch-measure-label, .ch-beat-label, .ch-chord-position-label, .ch-lyric-line-label) {
      display: none !important;
    }
  `);
}

ChScore.prototype._loadEventListeners = function () {
  // Abort controller can be used to cancel event listeners if the score is removed
  this._controller = new AbortController();

  // Print
  let previousLayout = null;
  globalThis.addEventListener('beforeprint', (event) => {
    // TODO: Add blank space at the top of each page (except for the first page), so that systems on subsequent pages aren't higher than the title when viewing them side-by-side
    previousLayout = this._currentOptions.layout;
    this.setOptions({ layout: 'print' });
  }, { signal: this._controller.signal })
  globalThis.addEventListener('afterprint', (event) => {
    this.setOptions({ layout: previousLayout });
  }, { signal: this._controller.signal })

  // Score tap
  const respondToTap = (event, isLongPress = false) => {
    if (!this._currentOptions?.customEvents?.includes('ch:tap')) return;
    this._container.dispatchEvent(new CustomEvent('ch:tap', { detail: {
      pointData: this._getPointData(event.clientX, event.clientY),
      pointerEvent: event,
      isLongPress: isLongPress,
    } }));
  }

  // Score pointer down
  let downTarget = null;
  let tapTimeoutId = null;
  const respondToPointerDown = (event) => {
    downTarget = event.target;
    tapTimeoutId = setTimeout(() => {
      tapTimeoutId = null;
      respondToTap(event, true);
    }, 500);
  }
  this._container.addEventListener('pointerdown', respondToPointerDown, { signal: this._controller.signal });

  // Score pointer up
  const respondToPointerUp = (event) => {
    clearTimeout(tapTimeoutId);
    if (tapTimeoutId !== null && event.target === downTarget && event.type === 'pointerup') {
      respondToTap(event);
    }
    tapTimeoutId = null;
  }
  this._container.addEventListener('pointerup', respondToPointerUp, { signal: this._controller.signal });
  this._container.addEventListener('pointerleave', respondToPointerUp, { signal: this._controller.signal });

  // Score hover
  let hoverState = {};
  const respondToMouseMove = (event, ignoreThrottle = false) => {
    if (!this._currentOptions?.customEvents?.includes('ch:hover')) return;
    if (!ignoreThrottle && this._isThrottled('mousemove', 100)) return;
    const pointData = this._getPointData(event.clientX, event.clientY);
    const pointDataValues = Object.entries(pointData).map(e => (e ?? '').toString()).join(';');
    const hoverStateValues = Object.entries(hoverState).map(e => (e ?? '').toString()).join(';');
    if (pointDataValues === hoverStateValues) return;
    hoverState = pointData;
    this._container.dispatchEvent(new CustomEvent('ch:hover', { detail: {
      pointData: structuredClone(pointData),
    } }));
  }
  this._container.addEventListener('mousemove', (event) => respondToMouseMove(event), { signal: this._controller.signal });
  this._container.addEventListener('mouseleave', (event) => respondToMouseMove(event, true), { signal: this._controller.signal });

  // Pinch to zoom (general)
  let initialPinchScale = null;
  let targetPinchScale = null;
  const clampScale = (scale) => Math.min(100, Math.max(15, scale));
  const getTouchDistance = (t1, t2) => Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
  const getCurrentScale = () => {
    if (Array.isArray(this._currentOptions.scale)) {
      return Number.parseInt(this._container.dataset.chScale);
    } else {
      return this._currentOptions.scale;
    }
  };
  const applyPinchTransform = () => {
    this._container.dataset.chPinch = '';
    if (initialPinchScale != null && targetPinchScale != null) {
      const cssRatio = clampScale(targetPinchScale) / initialPinchScale;
      this._pages[0].style.transformOrigin = 'top left';
      this._pages[0].style.transform = `scale(${cssRatio})`;
      this._container.style.overflow = 'clip';
    }
  };
  const finalizePinch = () => {
    this._pages[0].style.transform = '';
    this._pages[0].style.transformOrigin = '';
    this._container.style.overflow = '';
    initialPinchScale = null;
    if (targetPinchScale != null) {
      const clamped = clampScale(targetPinchScale);
      targetPinchScale = null;
      if (Math.round(clamped) !== getCurrentScale()) {
        this.setOptions({ scale: clamped });
      }
    }
    this._container.removeAttribute('data-ch-pinch');
  };

  // Pinch to zoom (touch screens)
  let pinchStartDistance = null;
  this._container.addEventListener('touchstart', (event) => {
    if (event.touches.length === 2) {
      pinchStartDistance = getTouchDistance(event.touches[0], event.touches[1]);
      initialPinchScale = getCurrentScale();
    }
  }, { signal: this._controller.signal });
  this._container.addEventListener('touchmove', (event) => {
    if (event.touches.length === 2 && pinchStartDistance != null) {
      event.preventDefault();
      const ratio = getTouchDistance(event.touches[0], event.touches[1]) / pinchStartDistance;
      targetPinchScale = initialPinchScale * ratio;
      applyPinchTransform();
    }
  }, { passive: false, signal: this._controller.signal });
  const resetTouch = () => { pinchStartDistance = null; finalizePinch(); };
  this._container.addEventListener('touchend', resetTouch, { signal: this._controller.signal });
  this._container.addEventListener('touchcancel', resetTouch, { signal: this._controller.signal });

  // Pinch to zoom (Safari trackpad)
  let gestureActive = false;
  this._container.addEventListener('gesturestart', (event) => {
    event.preventDefault();
    gestureActive = true;
    initialPinchScale = getCurrentScale();
  }, { passive: false, signal: this._controller.signal });
  this._container.addEventListener('gesturechange', (event) => {
    event.preventDefault();
    if (initialPinchScale != null) {
      targetPinchScale = initialPinchScale * event.scale;
      applyPinchTransform();
    }
  }, { passive: false, signal: this._controller.signal });
  this._container.addEventListener('gestureend', (event) => {
    event.preventDefault();
    gestureActive = false;
    finalizePinch();
  }, { passive: false, signal: this._controller.signal });

  // Pinch to zoom (Chrome/Firefox trackpad) and ctrl+scroll (all browsers)
  let wheelPinchFrameId = null;
  this._container.addEventListener('wheel', (event) => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    if (gestureActive) return; // Safari gesture is handling the zoom
    if (initialPinchScale == null) initialPinchScale = getCurrentScale();
    if (targetPinchScale == null) targetPinchScale = getCurrentScale();
    targetPinchScale += -event.deltaY * 0.3; // Decimal can be adjusted to tune sensitivity
    targetPinchScale = clampScale(targetPinchScale);
    applyPinchTransform();
    // Finalize after a pause in wheel events
    clearTimeout(wheelPinchFrameId);
    wheelPinchFrameId = setTimeout(finalizePinch, 200);
  }, { passive: false, signal: this._controller.signal });

  // Score container resize
  this._resizeObserver = new ResizeObserver(this._debounce((entries) => {
    if (!this._scoreData) return;
    for (const entry of entries) {
      const width = Math.round(entry.borderBoxSize[0].inlineSize);
      const height = Math.round(entry.borderBoxSize[0].blockSize);
      const fixedHeight = (Array.isArray(this._currentOptions.scale) || this._currentOptions.layout === 'paginated');
      if (width !== Number.parseInt(this._container.dataset.chWidth) || (fixedHeight && height !== Number.parseInt(this._container.dataset.chHeight))) {
        this.setOptions(this._currentOptions);
      }
      this._container.dataset.chWidth = width;
      this._container.dataset.chHeight = height;
    }
  }, 100));
  this._resizeObserver.observe(this._container, { box: 'border-box' });

  // Score container page change
  this._pageObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.add('active');
      } else {
        entry.target.classList.remove('active');
      }
    }
    if (this._currentOptions.customEvents.includes('ch:pagechange')) {
      const pageState = this.getPageState();
      if (pageState.currentPageNumber != null) {
        this._container.dispatchEvent(new CustomEvent('ch:pagechange', { detail: {
          pageState: pageState,
        } }));
      }
    }
  }, { root: this._container, threshold: 0.75 });
}


/********************** Public methods **********************/

ChScore.prototype.load = async function (format, {
    scoreId = null, lang = 'en', scoreUrl = null, scoreContent = null,
    midiUrl = null, midiNoteSequence = null,
    partsTemplate = null, parts = null,
    sectionsTemplate = null, sections = null,
    lyricsUrl = null, lyricsText = null,
    chordSets = null, fermatas = null,
    injectedSyllables = null,
    lyricLinesTemplate = null, hyphenatedWords = null
  }, options = this._defaultOptions) {
  this._container.dataset.chStatus = 'preparing';
  if (!format || !(scoreUrl || scoreContent)) {
    console.error(`Score data is incomplete: format and scoreUrl (or scoreContent) are required. Loading default score.`);
    format = this._defaultInputData.format;
    scoreContent = this._defaultInputData.scoreContent;
  }

  const safeFetch = async (...args) => {
    try {
      const response = await fetch(...args);
      if (response.ok) {
        return response;
      } else {
        throw new Error(`Failed to fetch URL. HTTP error: ${response.status}.`);
      }
    } catch (err) {
      if (err instanceof TypeError) { // CORS error, etc.
        throw new Error('Failed to fetch URL. See console for details.');
      } else {
        throw err;
      }
    }
  }

  // Wait for dependencies and fetch remote resources
  let midiArray;
  await Promise.all([
    this._chDependenciesLoaded,
    (async () => {
      if (scoreUrl && !scoreContent) {
        const response = await safeFetch(scoreUrl);
        scoreContent = await (format === 'mxl' ? response.arrayBuffer() : response.text());
      }
    })(),
    (async () => {
      if (midiUrl && !midiNoteSequence) {
        const response = await safeFetch(midiUrl);
        midiArray = await response.arrayBuffer();
      }
    })(),
    (async () => {
      if (lyricsUrl && !lyricsText) {
        const response = await safeFetch(lyricsUrl);
        lyricsText = await response.text();
      }
    })(),
  ]);

  // Instantiate Verovio toolkit (releasing the previous instance if needed)
  this._container.dataset.chStatus = 'processing';
  this._releaseVrvToolkit();
  this._vrvToolkit = new verovio.toolkit();
  this.setOptions(options, false);

  // Attempt to unzip MXL to MusicXML (will be a no-op in certain environments)
  if (scoreContent instanceof ArrayBuffer) {
    scoreContent = await this._unzipMusicXml(scoreContent) ?? scoreContent;
  }

  // Load score into Verovio
  if (scoreContent instanceof ArrayBuffer) {
    // MXL (compressed MusicXML)
    this._vrvToolkit.loadZipDataBuffer(scoreContent);
  } else {
    // MusicXML, MEI, ABC, Humdrum, or PAE string
    if (format === 'abc') {
      scoreContent = scoreContent.replace(/^\s+/gm, '');
    } else if (format === 'musicxml' || format === 'mxl') {
      scoreContent = this._optimizeMusicXml(scoreContent);
    }
    this._vrvToolkit.loadData(scoreContent);
  }

  // Get MIDI from Verovio if needed
  let midiType;
  if (!midiNoteSequence && !midiArray) {
    midiArray = Uint8Array.from(atob(this._vrvToolkit.renderToMIDI()), c => c.charCodeAt(0));
    midiType = 'verovio';
  }

  // Create scoreData object
  this._scoreData = {
    scoreMetadata: {},
    features: {
      hasLyrics: false, hasPartInfo: false, hasMelodyInfo: false, hasChordSets: false,
      hasChordSymbols: false, hasFingeringMarks: false,
      hasTwoPartMelody: false, hasRound: false, hasDescant: false, hasOstinato: false,
      hasObbligato: false,
      hasRepeatOrJump: false, hasIntroBrackets: false, hasPickupMeasure: false, hasMelisma: false, hasExtenderLine: false,
      hasTiedNotes: false, hasFermatas: false, hasClefChange: false, hasTimeSignatureChange: false,
      hasKeySignatureChange: false, hasTempoChange: false, hasPartsChange: false,
      hasMelodyPartChange: false, hasExpansion: false, hasHelpText: false, hasInlineVerseNumbers: false,
      hasSkippedSyllables: false, hasSecondaryLyrics: false, hasVersesBelow: false,
    },
    meiStringOriginal: this._vrvToolkit.getMEI(),
    midiNoteSequence: midiNoteSequence ?? core.midiToSequenceProto(midiArray),
    midiType: midiType ?? null,
    parts: parts ?? [],
    partsById: null,
    sections: sections ?? [],
    sectionsById: null,
    templates: null,
    lyricLineBreaks: null,
    chordSets: chordSets ?? [],
    chordSetsById: null,
    harmStaffNumber: '1',
    trebleClefStaffNumbersSelector: '',
    fermatas: fermatas ?? [],
    hyphenatedWords: hyphenatedWords ?? [],
    injectedSyllables: injectedSyllables ?? [],
  };

  this._suppliedTemplates = {
    parts: partsTemplate ?? null,
    sections: sectionsTemplate ?? null,
    lyricLines: lyricLinesTemplate ?? null,
  };
  // '/force' says the sections template is the authority and the engraving is not: what it
  // names is what the song has, whatever the score's own verse numbers and leftover words say.
  this._forcedSections = CH_FORCE_FLAG.test(sectionsTemplate ?? '');

  // A section header with no words under it (such as [Introduction] or [Interlude]) has
  // nothing to align, so it's dropped: within each block, a header followed by another
  // header or by nothing, and then any block left empty
  this._suppliedLyricsText = (lyricsText || '').split(/\n\s*\n/)
    .map(block => block.trim().split('\n')
      .filter((line, index, lines) => !this._patterns.stanzaHeader.test(line)
        || (index + 1 < lines.length && !this._patterns.stanzaHeader.test(lines[index + 1])))
      .join('\n'))
    .filter(Boolean)
    .join('\n\n') || null;

  // Process MEI, draw SVG, and load MIDI
  this._parseAndAnnotateMei(scoreId, lang);
  // TODO: Transposition doesn't take effect when setOptions is called above, because the MEI isn't parsed yet. Calling setOptions again here fixes it, but I'd like to find a cleaner fix.
  if (this._currentOptions.keySignatureId) this.setOptions(this._currentOptions, false);
  this._drawScore();
  this._loadMidi();

  if (this._currentOptions.customEvents.includes('ch:scoreload')) {
    this._container.dispatchEvent(new CustomEvent('ch:scoreload', { detail: {
      scoreData: this._scoreData,
    } }));
  }
  return this._scoreData;
}

ChScore.prototype.setOptions = function (optionsToUpdate, redraw = true) {
  const updatedOptionKeys = [];
  this._currentOptions = this._currentOptions ?? {};
  for (const key of Object.keys(this._defaultOptions)) {
    // Make sure current options has correct signature (based on default options)
    this._currentOptions[key] = this._currentOptions[key] ?? this._defaultOptions[key];
    // Update option values
    if (Object.hasOwn(optionsToUpdate, key)) {
      // Normalize scale option
      if (key === 'scale') {
        let scale = optionsToUpdate.scale;
        if (Array.isArray(optionsToUpdate.scale)) {
          scale = [Math.round(Number.parseFloat(scale.at(0))), Math.round(Number.parseFloat(scale.at(-1)))];
          if (scale[0] === scale[1]) scale = scale[0] ?? optionsToUpdate.scale;
        } else {
          scale = Math.round(Number.parseFloat(optionsToUpdate.scale));
        }
        optionsToUpdate.scale = scale;
      }
      // Track which values changed
      if ((optionsToUpdate[key] ?? '').toString() !== (this._currentOptions[key] ?? '').toString()) {
        updatedOptionKeys.push(key);
        this._currentOptions[key] = optionsToUpdate[key];
      }
    }
  }

  // Add attributes: @data-ch-layout, @data-ch-scale-to-fit
  this._container.dataset.chLayout = this._currentOptions.layout;
  this._container.dataset.chScaleToFit = Array.isArray(this._currentOptions.scale);

  // Get default Verovio options
  // If scale option is an array (min and max values), final scale is calculated when drawing the SVG
  const verovioOptions = structuredClone(this._defaultVerovioOptions);
  verovioOptions.scale = Array.isArray(this._currentOptions.scale) ? null : this._currentOptions.scale;
  verovioOptions.pageWidth = Math.max(this._container.offsetWidth, 100);

  // Set page size and scale
  if (this._currentOptions.layout === 'print') {
    verovioOptions.mmOutput = true;
    verovioOptions.scale = 100;
    verovioOptions.pageWidth = 172 * 10; // 172mm (A4-210mm paper size, minus 19mm margin)
    verovioOptions.systemMaxPerPage = 1; // Separate page (SVG element) for each system, so systems wrap cleanly to the next printed page (instead of being split between pages)
  } else if (this._currentOptions.layout === 'vertical-scroll') {
    verovioOptions.pageHeight = 60000; // Maximum allowed by Verovio
  } else if (this._currentOptions.layout === 'horizontal-scroll') {
    verovioOptions.breaks = 'none'
  } else if (this._currentOptions.layout === 'paginated') {
    verovioOptions.systemMaxPerPage = 1;
    verovioOptions.pageHeight = Math.max(this._container.offsetHeight, 100);
  }
  this._container.dataset.chScale = Number.parseInt(verovioOptions.scale);
  this._container.style.setProperty('--ch-scale', Number.parseInt(verovioOptions.scale));

  // Set margin and spacing
  const shapeClassNames = (this._currentOptions.drawBackgroundShapes || []).concat(this._currentOptions.drawForegroundShapes || []);
  if (shapeClassNames.length > 0) {
    // Each row of labels below the system after the first needs more room, both between
    // systems and under the last one
    const extraRows = Object.keys(this._belowSystemLabelHeaders)
      .filter(className => shapeClassNames.includes(className)).length - 1;
    if (extraRows >= 0) {
      const extraHeight = extraRows * this._belowSystemLabelRowHeight;
      verovioOptions.spacingSystem = Math.max(verovioOptions.spacingSystem,
        12 + Math.ceil(extraHeight / this._verovioSpacingUnit));
      verovioOptions.pageMarginBottom = Math.max(verovioOptions.pageMarginBottom,
        20 + Math.ceil(extraHeight / this._verovioMarginUnit));
    }
    if (shapeClassNames.includes('ch-lyric-line-label')) {
      verovioOptions.pageMarginLeft = Math.max(verovioOptions.pageMarginLeft, 90);
    }
    if (shapeClassNames.includes('ch-staff-label')) {
      verovioOptions.pageMarginLeft = Math.max(verovioOptions.pageMarginLeft, 150);
    }
  }
  if (this._currentOptions.showChordSet && this._currentOptions.showChordSetImages) {
    verovioOptions.spacingLinear = 1.0;
    verovioOptions.spacingNonLinear = 0.5;
    verovioOptions.spacingSystem += 22;
    verovioOptions.pageMarginTop += 220;
  }
  if (this._currentOptions.showMeasureNumbers) {
    verovioOptions.pageMarginLeft = Math.max(verovioOptions.pageMarginLeft, 30);
    verovioOptions.pageMarginRight = Math.max(verovioOptions.pageMarginRight, 30);
  }
  if (this._currentOptions.showMelodyOnly) {
    verovioOptions.spacingSystem += 5;
    verovioOptions.pageMarginBottom += 20;
  }
  // The margins above are in screen pixels; Verovio takes them at the scale drawn
  this._pageMarginsPx = Object.fromEntries(['pageMarginTop', 'pageMarginBottom', 'pageMarginLeft', 'pageMarginRight']
    .map(name => [name, verovioOptions[name]]));
  Object.assign(verovioOptions, this._pageMarginsAtScale(verovioOptions.scale ?? 100));

  // Transpose
  const keySignatureInfo = this._scoreData?.keySignatureInfo;
  if (this._currentOptions.keySignatureId && keySignatureInfo) {
    const nearbyKeyIndex = keySignatureInfo.nearbyKeySignatures.findIndex(ks => ks.keySignatureId === this._currentOptions.keySignatureId);
    const nearbyKeyInfo = keySignatureInfo.nearbyKeySignatures[nearbyKeyIndex];
    // TODO: Figure out why nearbyKeyInfo is undefined when transposing "His Voice As the Sound" (HHC)
    if (nearbyKeyInfo) {
      const directionOperator = nearbyKeyIndex < 7 ? '-' : nearbyKeyIndex > 7 ? '+' : '';
      verovioOptions.transpose = directionOperator + nearbyKeyInfo.meiPnameAccid;
    }
  }

  this._vrvToolkit.resetOptions();
  this._vrvToolkit.setOptions(verovioOptions);

  // Reload score, if it was loaded previously
  if (this._vrvToolkit.getPageCount() > 0) {
    if (updatedOptionKeys.some(key => ['showMelodyOnly', 'showChordSet', 'showChordSetImages', 'showFingeringMarks', 'showMeasureNumbers', 'hideSectionIds', 'expandScore'].includes(key))) {
      this._updateMei();
    }

    // Some options require loading the data into Verovio again
    // See https://github.com/rism-digital/verovio/discussions/4142
    if (verovioOptions.transpose !== this._previousVerovioOptions.transpose || verovioOptions.expand !== this._previousVerovioOptions.expand || verovioOptions.expandNever !== this._previousVerovioOptions.expandNever || verovioOptions.expandAlways !== this._previousVerovioOptions.expandAlways) {
      this._vrvToolkit.loadData(this._scoreData.meiString);
    } else {
      this._vrvToolkit.redoLayout();
    }

    if (redraw) this._drawScore();
  }

  this._previousVerovioOptions = verovioOptions;
}

ChScore.prototype.getOptions = function () {
  return structuredClone(this._currentOptions);
}

ChScore.prototype.getScoreData = function () {
  return this._scoreData;
}

ChScore.prototype.getScoreContainer = function () {
  return this._container;
}

ChScore.prototype.getKeySignatureInfo = function () {
  return this._scoreData.keySignatureInfo;
}

ChScore.prototype.getPageState = function () {
  let currentPageNumber;
  const pageNumbers = [];
  for (const page of this._pages) {
    const pageNumber = Number.parseInt(page.dataset.chPage);
    if (page.classList.contains('active')) currentPageNumber = pageNumber;
    pageNumbers.push(pageNumber);
  }
  return {
    currentPageNumber: currentPageNumber,
    pageNumbers: pageNumbers,
  }
}

ChScore.prototype.jumpToPage = function (pageNumber, animate = false) {
  const pageState = this.getPageState();
  const currentPageIndex = pageState.pageNumbers.indexOf(pageState.currentPageNumber);
  if (currentPageIndex == null) return;
  if (pageNumber === 'previous') {
    pageNumber = pageState.pageNumbers.at(Math.max(currentPageIndex - 1, 0));
  } else if (pageNumber === 'next') {
    pageNumber = pageState.pageNumbers.at(currentPageIndex + 1) ?? pageState.pageNumbers.at(-1);
  }
  const scrollBehavior = animate ? 'smooth' : 'instant';
  this._container.querySelector(`[data-ch-page="${pageNumber}"]`).scrollIntoView({ behavior: scrollBehavior, block: 'nearest', inline: 'center', container: 'nearest' });
}

ChScore.prototype.getMidi = function (format = 'note-sequence') {
  const noteSequence = this._scoreData.midiNoteSequence;
  if (format === 'note-sequence') {
    return noteSequence;
  } else {
    const byteArray = core.sequenceProtoToMidi(noteSequence);
    if (format === 'blob') {
      return new Blob([byteArray], { type: 'audio/midi' });
    } else if (format === 'array-buffer') {
      return byteArray.toArray();
    }
  }
}

// Lyrics in the order they're sung, each section under a bracketed header ("[Verse 1]"), in
// the same format lyricsText is given in. A section with no words (an introduction) gets its
// header alone; a two-part song's shared verse gets one block per part ("[Verse 3a]").
// Null if no section has words.
ChScore.prototype.getLyrics = function (annotated = false) {
  const sections = this._scoreData?.sections ?? [];
  if (!sections.some(section => section.lyricsText)) return null;

  return sections.flatMap(section => {
    const name = section.name || this._stanzaName({ ...section });
    // Read back by _extractLyricStanzas, which maps the letter to the part the same way
    const blocks = section.partLyrics?.length > 1
      ? section.partLyrics.map((lyrics, index) =>
        [`${name}${String.fromCharCode('a'.charCodeAt(0) + index)}`, lyrics])
      : [[name, section]];
    return blocks.map(([header, lyrics]) =>
      `[${header}]\n${(annotated ? lyrics.lyricsAnnotated : lyrics.lyricsText) || ''}`.trim());
  }).join('\n\n');
}

// Free the Verovio toolkit's WASM-side object. It is an Emscripten object the module holds
// until destroyed, so without this, loading score after score into one page leaves every
// previous toolkit behind and each load gets slower. Safe to call when there is none.
ChScore.prototype._releaseVrvToolkit = function () {
  try { this._vrvToolkit?.destroy(); } catch (error) { /* already gone */ }
  this._vrvToolkit = null;
}

ChScore.prototype.removeScore = function () {
  this._removeStylesheets();
  this._resizeObserver?.disconnect();
  this._pageObserver?.disconnect();
  this._controller?.abort();
  this._container.innerHTML = '';
  const attributeNames = this._container.getAttributeNames();
  for (const attributeName of attributeNames) {
    if (attributeName.startsWith('data-ch-')) {
      this._container.removeAttribute(attributeName);
    }
  }
  this._container.style.removeProperty('--ch-scale');
  this._releaseVrvToolkit();
  this._container.score = undefined;
}


/********************** Private methods: loading **********************/

ChScore.prototype._loadMidi = function () {
  if (!this._scoreData.midiNoteSequence) {
    // If score was expanded, load a version of the score without the introduction before generating MIDI
    if (this._currentOptions.expandScore) this._vrvToolkit.loadData(this._scoreData.meiStringComplete);
    const midiArray = Uint8Array.from(atob(this._vrvToolkit.renderToMIDI()), c => c.charCodeAt(0));
    this._scoreData.midiNoteSequence = core.midiToSequenceProto(midiArray);
    this._scoreData.midiType = 'verovio';
    return this._loadMidi();
  }

  let midiNoteStartTimes;
  let midiNoteSequence = this._scoreData.midiNoteSequence;

  // Sort MIDI notes for easier alignment with score notes
  // Also remove duplicate notes (example: songs in 1985 Hymns have both piano notes and SATB notes)
  const filteredNotes = [];
  const uniqueNoteKeys = new Set();
  const uniqueStartTimes = new Set();
  for (const note of midiNoteSequence.notes) {
    const key = `${note.startTime}_${note.endTime}_${note.pitch}`;
    if (!uniqueNoteKeys.has(key)) {
      filteredNotes.push(note);
      uniqueNoteKeys.add(key);
      uniqueStartTimes.add(note.startTime);
    }
  }
  midiNoteSequence.notes = filteredNotes.sort((a, b) => a.startTime - b.startTime || a.pitch - b.pitch || (a.endTime - a.startTime) - (b.endTime - b.startTime));
  midiNoteStartTimes = [...uniqueStartTimes].sort((a, b) => a - b);

  // Check MIDI for errors
  if (midiNoteStartTimes.length === this._scoreData.audibleExpandedChordPositions.length) {
    this._scoreData.midiType = 'complete';
  } else if (midiNoteStartTimes.length === this._scoreData.audibleChordPositions.length) {
    this._scoreData.midiType = 'minimal';
  } else {
    if (this._scoreData.midiType === 'verovio') {
      console.error(`Error: Failed to load Verovio-generated MIDI. MIDI chord positions: ${midiNoteStartTimes.length}; MEI audible chord positions: ${this._scoreData.audibleChordPositions.length}; MEI expanded audible chord positions: ${this._scoreData.audibleExpandedChordPositions.length}.`);
      return;
    } else {
      console.warn(`Warning: Chord position mismatch. MIDI chord positions: ${midiNoteStartTimes.length}; MEI audible chord positions: ${this._scoreData.audibleChordPositions.length}; MEI expanded audible chord positions: ${this._scoreData.audibleExpandedChordPositions.length}. Falling back to Verovio-generated MIDI.`);
      this._scoreData.midiNoteSequence = null;
      return this._loadMidi();
    }
  }

  // Sort notes into chord positions
  let previousAudibleChordPositionInfo;
  for (const midiNote of midiNoteSequence.notes) {
    const startTimeIndex = midiNoteStartTimes.indexOf(midiNote.startTime);
    let chordPosition = startTimeIndex;
    if (this._scoreData.midiType === 'minimal') {
      chordPosition = this._scoreData.audibleChordPositions[startTimeIndex];
    } else if (this._scoreData.midiType === 'complete') {
      midiNote.expandedChordPosition = this._scoreData.audibleExpandedChordPositions[startTimeIndex];
      const expandedChordPositionInfo = this._scoreData.expandedChordPositions[midiNote.expandedChordPosition];
      chordPosition = expandedChordPositionInfo.chordPositionInfo.chordPosition;
    }
    const chordPositionInfo = this._scoreData.chordPositions[chordPosition];
    if (chordPositionInfo.chordPosition !== previousAudibleChordPositionInfo?.chordPosition) {
      chordPositionInfo.midiStartTime = midiNote.startTime;
      chordPositionInfo.midiQpm = this._getQpmAtTime(chordPositionInfo.midiStartTime, midiNoteSequence.tempos);

      // Update previous chord positions
      if (previousAudibleChordPositionInfo) {
        previousAudibleChordPositionInfo.midiEndTime = midiNote.startTime;
        previousAudibleChordPositionInfo.midiDuration = previousAudibleChordPositionInfo.midiEndTime - previousAudibleChordPositionInfo.midiStartTime;
        const previousQpm = previousAudibleChordPositionInfo.midiQpm;
        const previousChordPositionInfo = this._scoreData.chordPositions[chordPosition - 1];
        if (previousChordPositionInfo && previousChordPositionInfo.midiStartTime === null) {
          // Previous chord position didn't have notes
          const restDuration = this._getMidiDuration(previousChordPositionInfo.durationQ, previousQpm);
          previousChordPositionInfo.midiQpm = previousQpm;
          previousChordPositionInfo.midiStartTime = chordPositionInfo.midiStartTime - restDuration;
          previousChordPositionInfo.midiEndTime = chordPositionInfo.midiStartTime;
          previousChordPositionInfo.midiDuration = restDuration;
          previousAudibleChordPositionInfo.midiEndTime -= restDuration;
          previousAudibleChordPositionInfo.midiDuration -= restDuration;
        }
      }
    }
    chordPositionInfo.midiEndTime = Math.max(chordPositionInfo.midiEndTime, midiNote.endTime);
    if (!Object.hasOwn(chordPositionInfo.midiNotesByPitch, midiNote.pitch)) {
      chordPositionInfo.midiNotesByPitch[midiNote.pitch] = [];
    }
    chordPositionInfo.midiNotesByPitch[midiNote.pitch].push(midiNote);
    previousAudibleChordPositionInfo = chordPositionInfo;
  }
  previousAudibleChordPositionInfo.midiEndTime = midiNoteSequence.totalTime;
  previousAudibleChordPositionInfo.midiDuration = previousAudibleChordPositionInfo.midiEndTime - previousAudibleChordPositionInfo.midiStartTime;

  // Adjust duration of notes with fermatas
  const fermataAdjustedChordPositions = [];
  for (const fermata of this._scoreData.fermatas) {
    if (fermata.durationFactor <= 1 || fermataAdjustedChordPositions.includes(fermata.chordPosition)) continue;
    const fermataElement = this._scoreData.meiParsed.querySelectorAll(`fermata[ch-chord-position="${fermata.chordPosition}"]`);
    if (fermataElement) {
      fermataAdjustedChordPositions.push(fermata.chordPosition);
      const chordPositionInfo = this._scoreData.chordPositions[fermata.chordPosition];

      // Get the previous chord position without a fermata to compare tempos. Example song with two fermata'ed chord positions in a row: Love at Home (1985 Hymns).
      let previousCpWithoutFermata = fermata.chordPosition - 1;
      while (fermataAdjustedChordPositions.includes(previousCpWithoutFermata) && previousCpWithoutFermata >= 0) {
        previousCpWithoutFermata -= 1;
      }
      if (previousCpWithoutFermata >= 0 && chordPositionInfo.midiQpm < this._scoreData.chordPositions[previousCpWithoutFermata].midiQpm * 0.7) {
        // Significant tempo drop – fermata is likely already encoded in MIDI
        continue;
      } else {
        const durationOffset = (chordPositionInfo.midiDuration * fermata.durationFactor) - chordPositionInfo.midiDuration
        chordPositionInfo.midiDuration = chordPositionInfo.midiDuration + durationOffset;
        chordPositionInfo.midiEndTime = chordPositionInfo.midiEndTime + durationOffset;
        for (const midiNotes of Object.values(chordPositionInfo.midiNotesByPitch)) {
          for (const midiNote of midiNotes) {
            midiNote.endTime = midiNote.endTime + durationOffset;
          }
        }
      }
    }
  }

  // Expand MIDI based on expanded chord positions, and align MIDI notes to MEI notes
  const allPartIds = Object.keys(this._scoreData.partsById);
  let startTimeCounter = 0;
  const expandedMidiNotes = [];
  for (const [expandedChordPosition, expandedChordPositionInfo] of this._scoreData.expandedChordPositions.entries()) {
    const sectionId = expandedChordPositionInfo.sectionId;
    const sectionInfo = this._scoreData.sectionsById[sectionId];
    const chordPositionInfo = expandedChordPositionInfo.chordPositionInfo;
    expandedChordPositionInfo.midiStartTime = startTimeCounter;

    const createMidiNote = (referenceMidiNotes, meiNotes, startTime, duration) => {
      const referenceNoteVelocities = referenceMidiNotes.map(mn => mn.velocity);
      const averageVelocity = Math.round(referenceNoteVelocities.reduce((accumulator, v) => accumulator + v, 0) / referenceNoteVelocities.length);

      const channels = [];
      for (const partId of meiNotes[0].partIds) {
        const channel = allPartIds.indexOf(partId) ?? 0;
        if (!channels.includes(channel)) channels.push(channel);
      }
      if (channels.length === 0) channels.push(0);
      return {
        startTime: startTime,
        endTime: startTime + duration,
        instrument: channels[0],
        program: 0,
        isDrum: false,
        pitch: meiNotes[0].pitch,
        velocity: averageVelocity,
        channels: channels,
        meiNotes: meiNotes,
      }
    }

    const notesAndRests = expandedChordPositionInfo.chordPositionInfo.notesAndRests;
    const chordPosition = expandedChordPositionInfo.chordPositionInfo.chordPosition;
    for (const note of notesAndRests) {
      // Skip notes on staves that don't apply to the current verse.
      // Example: "I Am a Child of God" (1989 Children’s Songbook), staff 1 (descant) should only be used with verse 3.
      if (!expandedChordPositionInfo.staffNumbers.includes(note.staffNumber)) continue;

      // Skip notes with a dash for lyrics in the current verse
      // Examples: "The Morning Breaks" (1985 Hymns, 1); "For All the Saints" (1985 Hymns, 82); "Oh, Come, All Ye Faithful" (1985 Hymns, 202); "Carry On" (1985 Hymns, 255)
      if (expandedChordPositionInfo.lyricIsSkipSymbol) continue;

      // Skip silent notes and rests
      // Examples: Tied notes in chorus of "It Is Well with My Soul"; mid-verse rests in "The Morning Breaks" (1985 Hymns) and "True to the Faith" (1985 Hymns)
      if (!note.isAudible) continue;

      // TODO: If multiple notes have the same pitch, align based on duration and pitch. Example: "hand," at the end of True to the Faith (1985 Hymns), there's a quarter note and half note with the same pitch. This causes an issue when animating the notes (both notes are held for the longer duration). Potential issue to figure out: MIDI notes generated by a MIDI keyboard aren't always an exact length (could be a fermata, or the pianist wasn't exact about when they lifted their finger).
      if (!Object.hasOwn(chordPositionInfo.midiNotesByPitch, note.pitch)) {
        console.warn(`Warning: Failed to align note #${note.elementId}`);
        continue;
      }

      const referenceMidiNotes = chordPositionInfo.midiNotesByPitch[note.pitch].filter(mn => mn.expandedChordPosition === expandedChordPosition || mn.expandedChordPosition == null);
      const referenceDuration = Math.max(...referenceMidiNotes.map(mn => mn.endTime - mn.startTime));

      // Check if note has tied note with lyrics
      if (note.tiedNoteId != null) {
        const tiedNote = this._scoreData.notesAndRestsById[note.tiedNoteId];
        const tiedExpandedChordPositions = this._scoreData.chordPositions[tiedNote.chordPosition].expandedChordPositions;
        // Ignore tied notes from other verses. Example: "I Know That My Savior Loves Me" (HHC), verse 2, has a tied note that goes into the first ending
        if (!Object.hasOwn(tiedExpandedChordPositions, sectionId)) continue;
        const tiedExpandedChordPosition = tiedExpandedChordPositions[sectionId][0];
        const tiedExpandedChordPositionInfo = this._scoreData.expandedChordPositions[tiedExpandedChordPosition];
        if (tiedExpandedChordPositionInfo) {
          // TODO: In the chorus of "It Is Well with My Soul", the tied note's expanded chord position has lyrics, causing the tied note to play as a separate MIDI note. Checking if the note itself has lyrics (tiedNote.lyricSyllables.length > 0) instead of the expanded chord position would fix this, but it breaks other cases, such as at the beginning of verse 5 of "The Morning Breaks." This is because in "The Morning Breaks," the lyrics are sung in all verses, but are only attached to the chord in the top staff. This could be resolved if there were a way to attach the lyrics to all the notes that are sung, instead of just the note/chord the MEI <verse> element is attached to.
          if (tiedExpandedChordPositionInfo.lyricSyllables.length > 0 && !tiedExpandedChordPositionInfo.lyricIsSkipSymbol) {
            // Create two MIDI notes with two MEI notes
            const shortenedMidiNote = createMidiNote(referenceMidiNotes, [note], startTimeCounter, referenceDuration - tiedExpandedChordPositionInfo.chordPositionInfo.midiDuration);
            expandedChordPositionInfo.midiNotes.push(shortenedMidiNote);
            if (!note.expandedChordPositions.includes(expandedChordPosition)) note.expandedChordPositions.push(expandedChordPosition);
            const tiedMidiNote = createMidiNote(referenceMidiNotes, [tiedNote], startTimeCounter + chordPositionInfo.midiDuration, referenceDuration - chordPositionInfo.midiDuration);
            tiedExpandedChordPositionInfo.midiNotes.push(tiedMidiNote);
            if (!tiedNote.expandedChordPositions.includes(tiedExpandedChordPosition)) tiedNote.expandedChordPositions.push(tiedExpandedChordPosition);
          } else {
            // Create one MIDI note with two MEI notes
            const newMidiNote = createMidiNote(referenceMidiNotes, [note, tiedNote], startTimeCounter, referenceDuration);
            expandedChordPositionInfo.midiNotes.push(newMidiNote);
            if (!note.expandedChordPositions.includes(expandedChordPosition)) note.expandedChordPositions.push(expandedChordPosition);
          }
        }
      } else {
        // Create one MIDI note with one MEI note
        const newMidiNote = createMidiNote(referenceMidiNotes, [note], startTimeCounter, referenceDuration);
        expandedChordPositionInfo.midiNotes.push(newMidiNote);
        if (!note.expandedChordPositions.includes(expandedChordPosition)) note.expandedChordPositions.push(expandedChordPosition);
      }
    }

    expandedMidiNotes.push(...expandedChordPositionInfo.midiNotes);
    const pauseAfter = (expandedChordPosition === sectionInfo.expandedChordPositionEnd && sectionInfo.pauseAfter) ? 0.25 : 0;
    startTimeCounter += chordPositionInfo.midiDuration + pauseAfter;
    expandedChordPositionInfo.midiEndTime = startTimeCounter;
  }
  midiNoteSequence.notes = expandedMidiNotes;
  midiNoteSequence.totalTime = startTimeCounter;


  // Convert MIDI QPM (quarter notes per minute) to metronome BPM
  function convertQpmToMetronomeBpm(qpm, timeSignatureArray) {
    let metronomeBpm = qpm;
    const timeSignature = timeSignatureArray.join('/');

    // Convert MIDI BPM to metronome BPM based on the time signature
    if (['1/1', '2/1', '3/1', '4/1', '5/1'].includes(timeSignature)) {
      // Simple meter (beat every whole note)
      metronomeBpm = qpm / 4;
    } else if (['1/2', '2/2', '3/2', '4/2', '5/2'].includes(timeSignature)) {
      // Simple meter (beat every half note)
      metronomeBpm = qpm / 2;
    } else if (['1/4', '2/4', '3/4', '4/4', '5/4'].includes(timeSignature)) {
      // Simple meter (beat every quarter note)
      metronomeBpm = qpm * 1;
    } else if (['1/8', '2/8', '3/8', '4/8', '5/8', '7/8', '8/8', '10/8', '11/8', '13/8', '14/8', '15/8'].includes(timeSignature)) {
      // Simple meter (beat every eighth note)
      metronomeBpm = qpm * 2;
    } else if (['1/16', '2/16', '3/16', '4/16', '5/16', '7/16', '8/16', '10/16', '11/16', '13/16', '14/16', '15/16'].includes(timeSignature)) {
      // Simple meter (beat every sixteenth note)
      metronomeBpm = qpm * 4;
    } else if (['6/2', '9/2', '12/2', '15/2', '18/2', '21/2', '24/2'].includes(timeSignature)) {
      // Compound meter (beat every 3 half notes)
      metronomeBpm = qpm / 2 / 3;
    } else if (['6/4', '9/4', '12/4', '15/4', '18/4', '21/4', '24/4'].includes(timeSignature)) {
      // Compound meter (beat every 3 quarter notes)
      metronomeBpm = qpm * 1 / 3;
    } else if (['6/8', '9/8', '12/8', '15/8', '18/8', '21/8', '24/8'].includes(timeSignature)) {
      // Compound meter (beat every 3 eighth notes)
      metronomeBpm = qpm * 2 / 3;
    } else if (['6/16', '9/16', '12/16', '15/16', '18/16', '21/16', '24/16'].includes(timeSignature)) {
      // Compound meter (beat every 3 sixteenth notes)
      metronomeBpm = qpm * 4 / 3;
    } else {
      // Beat every quarter note
      metronomeBpm = qpm;
    }

    return metronomeBpm;
  }

  this._scoreData.metronomeBeats = [];
  let beatNumber;
  let startQ = this._scoreData.expandedChordPositions[0].startQ;
  const totalQ = this._scoreData.expandedChordPositions.at(-1).endQ;
  while (startQ < totalQ) {
    const expandedChordPositionInfo = this._binaryFind(this._scoreData.expandedChordPositions, startQ, { key: 'startQ', findType: 'last-lte' });
    const chordPositionInfo = expandedChordPositionInfo.chordPositionInfo;
    const quartersPerMinute = chordPositionInfo.midiQpm;
    const measureInfo = this._scoreData.measures[chordPositionInfo.measureIndex];
    const timeSignature = measureInfo.timeSignature;
    const beatsPerMinute = convertQpmToMetronomeBpm(quartersPerMinute, timeSignature);
    const durationQToNextBeat = quartersPerMinute / beatsPerMinute;

    // Handle pickup measures that start mid-beat (example: It Is Well with My Soul)
    if (measureInfo.measureType === 'partial-pickup' && measureInfo.durationQ % durationQToNextBeat !== 0) {
      startQ += measureInfo.durationQ;
      continue;
    }

    let isDownbeat;
    let startSeconds;
    let beatStartQ;
    const startQDifference = startQ - expandedChordPositionInfo.startQ;
    if (startQDifference < 0.005) {
      isDownbeat = chordPositionInfo.isDownbeat;
      startSeconds = expandedChordPositionInfo.midiStartTime;
      beatStartQ = expandedChordPositionInfo.startQ;
    } else {
      startSeconds = expandedChordPositionInfo.midiStartTime + this._getMidiDuration(startQDifference, quartersPerMinute);
      beatStartQ = expandedChordPositionInfo.startQ + startQDifference;
    }

    if (isDownbeat) {
      beatNumber = 1;
    }
    this._scoreData.metronomeBeats.push({
      startQ: beatStartQ,
      isDownbeat: isDownbeat ?? false,
      beatNumber: beatNumber,
      midiBpm: Math.round(beatsPerMinute),
      midiStartTime: startSeconds,
    });

    startQ += durationQToNextBeat;
    if (beatNumber) beatNumber += 1;
  }

  // Fill in missing beat numbers for pickup measure
  // TODO: As Bread Is Broken doesn't have correct beat numbers, and introduction chord positions are wrong
  if (!this._scoreData.metronomeBeats[0].beatNumber) {
    let numBeatsWithoutBeatNumbers = 0;
    let previousBeatNumber;
    for (const beat of this._scoreData.metronomeBeats) {
      if (!beat.beatNumber) {
        numBeatsWithoutBeatNumbers += 1;
      } else if (beat.beatNumber === 1 && previousBeatNumber >= beat.beatNumber) {
        break;
      }
      previousBeatNumber = beat.beatNumber;
    }
    for (let b = numBeatsWithoutBeatNumbers - 1; b >= 0; b--) {
      this._scoreData.metronomeBeats[b].beatNumber = previousBeatNumber;
      previousBeatNumber -= 1;
    }
  }

  // Save changes to MIDI note sequence
  this._scoreData.midiNoteSequence = midiNoteSequence;

  if (this._currentOptions.customEvents.includes('ch:midiready')) {
    this._container.dispatchEvent(new CustomEvent('ch:midiready', { detail: {
      midiNoteSequence: midiNoteSequence,
    } }));
  }
}

// Extract font styles from font names
ChScore.prototype._normalizeFontStyling = function (element) {
  const fontFamily = (element.getAttribute('font-family') || '').toLowerCase();
  const currentStyle = element.getAttribute('font-style');
  const currentWeight = element.getAttribute('font-weight');
  let changed = false;
  if ((!currentStyle || currentStyle === 'normal') && fontFamily.includes('italic')) {
    element.setAttribute('font-style', 'italic');
    changed = true;
  }
  if ((!currentWeight || currentWeight === 'normal') && fontFamily.includes('bold')) {
    element.setAttribute('font-weight', 'bold');
    changed = true;
  }
  return changed;
}

// The font name with the styling words taken back out, once they are carried by
// font-style/font-weight: "McKay Neue ldsLat Italic, text" names the same family as
// "McKay Neue ldsLat, text" and shouldn't sort as a family of its own.
ChScore.prototype._fontFamilyWithoutStyling = function (fontFamily) {
  if (!fontFamily) return null;
  return fontFamily
    .split(',')
    .map(name => name.replace(/\s*\b(italic|bold)\b/gi, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(', ') || null;
}

// Collapse each line's runs of whitespace and trim it, then drop leading and trailing
// blank lines. Printed text blocks are wrapped for the page, not for a reader.
ChScore.prototype._cleanBlockWhitespace = function (text) {
  return text
    .split('\n').map(line => line.replace(/[^\S\n]+/g, ' ').trim()).join('\n')
    .replace(/^\n+|\n+$/g, '');
}

// Keep styling whitespace outside its markup, so a run's tags sit against the words
// they style: "<em>Words: </em>Anon." reads as "<em>Words:</em> Anon.". Scores put the
// separating space inside the styled run as often as not, and where the tags fall
// shouldn't depend on that. Newlines count too: a run ending its own text with a blank
// line would otherwise close its tag *after* that line, putting the blank-line boundary
// _getScoreMetadata splits text blocks on inside the markup and orphaning the tag onto
// the next block.
ChScore.prototype._normalizeMarkupWhitespace = function (text) {
  return text
    .replace(/<(em|strong)>(\s+)/g, '$2<$1>')
    .replace(/(\s+)<\/(em|strong)>/g, '</$2>$1');
}

// The verses printed on the page rather than sung from the staff, as text blocks.
// The one place `type === 'stanza'` is spelled, for the several readers that want them.
ChScore.prototype._stanzaTextBlocks = function () {
  return (this._scoreData.scoreMetadata?.textBlocks ?? []).filter(block => block.type === 'stanza');
}

// Items bucketed by a key, in first-seen order.
ChScore.prototype._groupBy = function (items, keyOf) {
  const groups = new Map();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
  }
  return groups;
}

// Clean up MusicXML so it can be cleanly converted to MEI
ChScore.prototype._optimizeMusicXml = function (musicXml) {
  const hasIntroBrackets = musicXml.includes('⌜') || musicXml.includes('⌝');
  const hasLyrics = musicXml.includes('<lyric');
  const hasTextBlocks = musicXml.includes('<credit');
  const hasEndings = musicXml.includes('<ending');
  const hasTimeOnly = musicXml.includes('time-only');
  const hasStems = musicXml.includes('<stem>');
  const hasJumps = musicXml.includes('dalsegno=') || musicXml.includes('tocoda=');
  const hasRests = musicXml.includes('<rest');
  const hasGrace = musicXml.includes('<grace');
  const hasHarmony = musicXml.includes('<harmony');
  const hasFinaleChords = musicXml.includes('exported as text');
  const hasWordChords = hasFinaleChords
    || (!hasHarmony && /<words[^>]*>\s*\(?(?:do|re|mi|fa|sol|la|si)/i.test(musicXml));
  const hasHarmonyText = hasWordChords || /<degree [^>]*print-object="no"|<bass-(?:step|separator) [^>]*text=/.test(musicXml);
  const hasOtherArticulations = musicXml.includes('<other-articulation');
  // (What _optimizeDirections fixes: a tempo mark, symbols, justify, a sign, spaces at a words' edge)
  const hasDirections = /<metronome|<symbol|justify=|<segno|<coda|<words[^>]*>\s|\s<\/words>/.test(musicXml);
  this._textBlockStyles = new Map();
  if (!hasIntroBrackets && !hasLyrics && !hasTextBlocks && !hasEndings && !hasTimeOnly && !hasStems
    && !hasJumps && !hasRests && !hasGrace && !hasHarmonyText && !hasOtherArticulations && !hasDirections) return musicXml;

  // Finale marks a chord it could only export as words with a processing instruction, which
  // linkedom drops, so the words it marks are tagged before parsing
  const parsed = (new DOMParser()).parseFromString(!hasFinaleChords ? musicXml : musicXml.replace(
    /<\?DoletFinale [^?]*\bchord\b[^?]*exported as text[^?]*\?>(\s*)<words\b/g, '$1<words ch-finale-chord=""'), 'text/xml');
  if (parsed.querySelector('parsererror')) return musicXml;

  let changed = false;
  const element = (name, text, attributes = {}) => {
    const created = parsed.createElement(name);
    created.textContent = text;
    for (const [key, value] of Object.entries(attributes)) created.setAttribute(key, value);
    return created;
  };

  // Move intro brackets (⌜ ⌝) to the correct document order (based on x-position)
  // relative to surrounding notes. When converting MusicXML to MEI, Verovio uses
  // document order to determine element position.
  if (hasIntroBrackets) {
    const adjacentNote = (element, direction) => {
      let sibling = element[direction];
      while (sibling && sibling.nodeName !== 'note') sibling = sibling[direction];
      return sibling;
    }
    const previousNote = (element) => adjacentNote(element, 'previousElementSibling');
    const nextNote = (element) => adjacentNote(element, 'nextElementSibling');

    for (const direction of parsed.querySelectorAll('direction')) {
      if (!['⌜', '⌝'].includes(direction.textContent.trim())) continue;
      // A bracket is never played; with a <sound> in it, Verovio makes it a <dynam> instead of
      // a <dir> ("Guíame, oh Salvador", Spanish Hymns)
      for (const sound of Array.from(direction.querySelectorAll('sound'))) {
        sound.remove();
        changed = true;
      }
      const positioned = direction.querySelector('[default-x]');
      const bracketX = positioned ? Number.parseFloat(positioned.getAttribute('default-x')) : null;
      if (bracketX === null || Number.isNaN(bracketX)) continue;

      for (let note = previousNote(direction); note && Number.parseFloat(note.getAttribute('default-x')) > bracketX; note = previousNote(direction)) {
        note.parentNode.insertBefore(direction, note);
        changed = true;
      }
      for (let note = nextNote(direction); note && Number.parseFloat(note.getAttribute('default-x')) < bracketX; note = nextNote(direction)) {
        note.parentNode.insertBefore(direction, note.nextSibling);
        changed = true;
      }
    }
  }

  // A voice whose only content in a measure is a whole rest is resting through it and
  // should say so: without measure="yes" Verovio reads <type>whole</type> literally, running a
  // 3/4 measure to four quarters and leaving every measure after it partial. Counted per
  // voice, since another voice can be singing through the same measure while this one rests.
  if (hasRests) {
    for (const measure of parsed.querySelectorAll('measure')) {
      const notesByVoice = this._groupBy(measure.querySelectorAll('note'),
        note => note.querySelector('voice')?.textContent?.trim() ?? '');
      for (const notes of notesByVoice.values()) {
        if (notes.length !== 1) continue;
        const rest = notes[0].querySelector('rest:not([measure])');
        if (!rest || notes[0].querySelector('type')?.textContent?.trim() !== 'whole') continue;
        rest.setAttribute('measure', 'yes');
        notes[0].querySelector('type').remove();
        changed = true;
      }
    }
  }

  // A grace *rest* is an engraver's invisible spacer, but Verovio times it from its <type>, which
  // can run a 3/4 measure to 4.5 quarters -- and an over-full measure shifts every measure number
  // after it, the numbers a stored template transfers by (see _measuresFrom). Dropped: they are
  // invisible and sound nothing.
  if (hasGrace) {
    for (const note of parsed.querySelectorAll('note')) {
      if (!note.querySelector('grace') || !note.querySelector('rest')) continue;
      note.remove();
      changed = true;
    }
  }

  // Chords Finale writes as words, never as <harmony>: the Spanish files' solfège chords above the
  // staff ("Do", "sol m", "La" then a small "7"), and any chord it couldn't export, which it marks
  // ("(G)" in "I Am a Child of God", CSB 2). Made <harmony> where the whole direction is one chord;
  // root-step@text and kind@text keep the printed text, which Verovio displays.
  if (hasWordChords) {
    const steps = { do: 'C', re: 'D', mi: 'E', fa: 'F', sol: 'G', la: 'A', si: 'B' };
    const alters = { '#': 1, '♯': 1, b: -1, '♭': -1 };
    const qualities = { '': 'major', m: 'minor', 7: 'dominant', m7: 'minor-seventh', maj7: 'major-seventh',
      9: 'dominant-ninth', m9: 'minor-ninth', dim: 'diminished', dim7: 'diminished-seventh', aug: 'augmented' };
    const step = (name) => name.length === 1 ? name.toUpperCase() : steps[name.toLowerCase()];
    for (const direction of parsed.querySelectorAll('direction')) {
      const children = [...direction.children];
      const parts = children.flatMap(child => child.localName === 'direction-type' ? [...child.children] : []);
      if (parts.length === 0 || parts.some(part => part.localName !== 'words')
        || children.some(child => !['direction-type', 'offset', 'staff', 'voice'].includes(child.localName))) continue;
      const printed = parts.map(part => part.textContent).join('').replace(/\s+/g, ' ').trim();
      const match = printed.match(this._patterns.wordChord);
      const [, open, root, accidental, quality, bass, bassAccidental, close] = match ?? [];
      if (!match || !open !== !close) continue;
      const isMarked = parts.some(part => part.hasAttribute('ch-finale-chord'));
      const isAbove = direction.getAttribute('placement') === 'above';
      // A root by letter only where Finale marks the chord: "A" or "E" alone could be anything
      if (root.length === 1 ? !(isMarked && /[A-G]/.test(root)) : !(isMarked || (!hasHarmony && isAbove))) continue;
      if (bass && (bass.length === 1) !== (root.length === 1)) continue;
      // The quality without what it adds or suspends
      const base = quality.toLowerCase().replace(/[\s()]|add\d+|sus\d|[#♯b♭]\d+/g, '');
      const sus = quality.match(/sus([24])/i);
      const kind = sus ? (sus[1] === '2' ? 'suspended-second' : 'suspended-fourth') : qualities[base];
      if (!kind || (sus && !['', '7'].includes(base))) continue;
      // As resource-parser writes a chord: the printed root, quality and bass as each element's
      // @text, the parentheses on the first and last. Made displayable below.
      const harmony = element('harmony', '', { placement: 'above' });
      const rootElement = element('root', '');
      rootElement.append(element('root-step', step(root), { text: open + root }));
      if (accidental) rootElement.append(element('root-alter', String(alters[accidental])));
      harmony.append(rootElement, element('kind', kind, { text: quality + (bass ? '' : close) }));
      if (bass) {
        const bassElement = element('bass', '');
        bassElement.append(element('bass-step', step(bass), { text: bass + close }));
        if (bassAccidental) bassElement.append(element('bass-alter', String(alters[bassAccidental])));
        harmony.append(bassElement);
      }
      harmony.append(...children.filter(child => ['offset', 'staff'].includes(child.localName)));
      direction.replaceWith(harmony);
      changed = true;
    }
    if (hasFinaleChords) {
      for (const words of parsed.querySelectorAll('words[ch-finale-chord]')) words.removeAttribute('ch-finale-chord');
    }
  }

  // Verovio prints a chord from its elements but ignores bass-step@text, bass-separator@text and
  // degree@print-object, so "(Do/Mi)" shows as "(Do/E" and "C7(sus4)" as "C7(7)". Where kind@text
  // gives the printed quality, the rest of what is printed is put after it.
  if (hasHarmonyText) {
    const accidentals = { '-2': '𝄫', '-1': '♭', 0: '', 1: '♯', 2: '𝄪' };
    for (const harmony of parsed.querySelectorAll('harmony')) {
      const kind = chChild(harmony, 'kind');
      const text = kind?.getAttribute('text');
      if (text == null || chChildren(harmony, 'kind').length > 1) continue;
      // A degree kind@text already prints. Finale's suspended chords print "7(sus4)" and write
      // only "7" there, the suspension printed from the kind.
      const unprinted = chChildren(harmony, 'degree').filter(degree => degree.getAttribute('print-object') === 'no');
      for (const degree of unprinted) degree.remove();
      const suspension = kind.textContent.trim().match(/^suspended-(second|fourth)$/);
      let printed = text;
      if (unprinted.length > 0 && suspension && text.trim() && !/sus/i.test(text)) {
        const sus = suspension[1] === 'second' ? 'sus2' : 'sus4';
        printed += kind.getAttribute('parentheses-degrees') === 'yes' ? `(${sus})` : sus;
      }
      if (unprinted.length > 0) {
        kind.setAttribute('text', printed);
        changed = true;
      }
      const bass = chChild(harmony, 'bass');
      const bassStep = bass && chChild(bass, 'bass-step');
      if (!bassStep) continue;
      const separator = chChild(bass, 'bass-separator');
      const accidental = accidentals[chChild(bass, 'bass-alter')?.textContent.trim() ?? 0];
      if (accidental === undefined || !(bassStep.hasAttribute('text') || separator?.hasAttribute('text'))) continue;
      kind.setAttribute('text', printed + (separator?.getAttribute('text') ?? '/')
        + (bassStep.getAttribute('text') ?? bassStep.textContent.trim()).replace(/\)?$/, `${accidental}$&`));
      bass.remove();
      changed = true;
    }
  }

  // Finale's piano fingerings can come out as an <other-articulation> of one digit, which
  // Verovio drops. Moved to <technical><fingering> on the same note. Example: I Will Walk with
  // Jesus (1004)
  if (hasOtherArticulations) {
    for (const articulation of parsed.querySelectorAll('articulations > other-articulation')) {
      const digit = articulation.textContent.trim();
      if (!/^[1-5]$/.test(digit)) continue;
      const articulations = articulation.parentElement;
      const notations = articulations.parentElement;
      const technical = chChild(notations, 'technical') ?? notations.appendChild(element('technical', ''));
      const fingering = element('fingering', digit, Object.fromEntries(['placement', 'default-x', 'default-y']
        .filter(name => articulation.hasAttribute(name)).map(name => [name, articulation.getAttribute(name)])));
      const placement = fingering.getAttribute('placement');
      // Verovio stacks a note's fingerings outward in document order, so the one printed nearest
      // the note goes first ("5" over "1" on a chord's top note)
      const y = (element) => Number.parseFloat(element.getAttribute('default-y'));
      const sign = placement === 'below' ? -1 : 1;
      const farther = chChildren(technical, 'fingering').find(other => other.getAttribute('placement') === placement
        && sign * y(other) > sign * y(fingering));
      technical.insertBefore(fingering, farther ?? null);
      articulation.remove();
      // Left holding only Finale's export comments
      if (articulations.children.length === 0) articulations.remove();
      changed = true;
    }
  }

  // Verovio builds the expansion from an ending's @number and drops any ending it can't
  // read, so that ending's music is never played. Some engravings leave the attribute empty
  // or wrong while printing the real label as element text ("1. 2.").
  if (hasEndings) {
    // The stop carries no text of its own, and the numbers being repaired are exactly the
    // ones that can't be trusted to pair start with stop, so pairing is by document order.
    let correction = null;
    for (const ending of parsed.querySelectorAll('ending')) {
      const number = ending.getAttribute('number');
      if (number === null) continue;
      const isStart = ending.getAttribute('type') === 'start';
      if (isStart) {
        const printed = (ending.textContent.match(/\d+/g) ?? []).join(',');
        correction = printed && printed !== number.replace(/\s/g, '') ? printed : null;
      }
      if (!correction) continue;
      ending.setAttribute('number', correction);
      changed = true;
      if (!isStart) correction = null;
    }
  }

  // Directions as Verovio draws them as printed: see _optimizeDirections
  if (hasDirections || hasIntroBrackets) changed = this._optimizeDirections(parsed, element) || changed;

  // Verovio reads @time-only in preference to the jump beside it, so a "to Coda" marked
  // for one playthrough is left out of the expansion entirely. Dropping it takes the jump
  // on the last playthrough, which is what it meant. Example: Close as a Quiet Prayer (HHC)
  if (hasTimeOnly) {
    for (const sound of parsed.querySelectorAll('sound[tocoda][time-only]')) {
      sound.removeAttribute('time-only');
      changed = true;
    }
  }

  // A jump names its marker by id, and Verovio can't resolve one pointing at an id the file
  // no longer holds (German "Gethsemane", HHC, marks the segno at 17 and jumps to 11).
  // Repointed only where exactly one marker of that kind exists, so there is no question
  // which was meant; with none at all there is nothing to repoint.
  if (hasJumps) {
    for (const [jump, marker] of [['dalsegno', 'segno'], ['tocoda', 'coda']]) {
      const ids = new Set([...parsed.querySelectorAll(`sound[${marker}]`)]
        .map(sound => sound.getAttribute(marker)));
      if (ids.size !== 1) continue;
      const [only] = ids;
      for (const sound of parsed.querySelectorAll(`sound[${jump}]`)) {
        if (ids.has(sound.getAttribute(jump))) continue;
        sound.setAttribute(jump, only);
        changed = true;
      }
    }
  }

  // Two voices sharing a staff are numbered top down, and _annotateFromTimemap reads a note's
  // part from that. A measure engraved the other way round -- voice 1 stems down beneath
  // voice 2 stems up -- makes it call the lower voice the melody and read its words. Swapped
  // back where one measure disagrees with those around it (Guide Us, O Thou Great Jehovah).
  if (hasStems) changed = this._renumberFlippedVoices(parsed) || changed;

  // With the numbering right, the words a held melody leaves to the voice below it can be
  // read off that voice and put where they are sung. Example: Come unto Jesus (Hymns #117).
  if (hasLyrics) {
    for (const lyric of parsed.querySelectorAll('lyric')) {
      const texts = chChildren(lyric, 'text');
      // A lyric holding only a space is a placeholder in the engraving, and would take up a
      // lyric row. Example: verse 4 above the staff in The Lord Is My Light (Hymns #89).
      if (texts.length > 0 && texts.every(text => !text.textContent.trim()) && !chChild(lyric, 'extend')) {
        lyric.remove();
        changed = true;
        continue;
      }
      // Convert bold and italic font names like "McKay Neue ldsLat Italic" to font style and weight attributes
      for (const text of texts) changed = this._normalizeFontStyling(text) || changed;
    }
    changed = this._moveHeldMelodyLyrics(parsed) || changed;
    changed = this._normalizeTypedHyphens(parsed) || changed;
    changed = this._mergeMarkOnlyLyrics(parsed) || changed;

    // An elision that prints a space is typography (French "né !"), not two vowels on one
    // note. Verovio reads a no-break space as MEI's space connector, but its XML parser drops
    // whitespace-only text, so any other space would come out as a breve.
    for (const elision of parsed.querySelectorAll('lyric > elision')) {
      const text = elision.textContent ?? '';
      if (/^\s+$/.test(text) && text !== CH_NBSP) {
        elision.textContent = CH_NBSP;
        changed = true;
      }
    }
  }

  // Clean up text blocks
  if (hasTextBlocks) {
    const markUpRun = (run) => {
      let text = run.textContent;
      if (run.getAttribute('font-weight') === 'bold') text = `<strong>${text}</strong>`;
      if (run.getAttribute('font-style') === 'italic') text = `<em>${text}</em>`;
      return text;
    };
    const numericAttribute = (element, name) => {
      const value = Number.parseFloat(element.getAttribute(name));
      return Number.isNaN(value) ? null : value;
    };
    // What a credit says about itself that the conversion to MEI would otherwise lose:
    // Verovio doesn't consistently carry font information across; `halign` is a literal
    // MusicXML attribute some engravers (Finale) set to override Verovio's own
    // derivation from `justify`; and printed position survives nowhere in the MEI, but
    // is what _getScoreMetadata puts the blocks back in reading order by. Keyed by the
    // text the block will be read from, since that's all the two sides share. Credits
    // with the same text (a title repeated as a later page's header) each keep their
    // own entry, in document order.
    const setStyle = (run, position) => {
      const key = this._cleanBlockWhitespace(run.textContent);
      if (!this._textBlockStyles.has(key)) this._textBlockStyles.set(key, []);
      this._textBlockStyles.get(key).push({
        fontFamily: this._fontFamilyWithoutStyling(run.getAttribute('font-family')),
        fontSize: run.getAttribute('font-size') || null,
        halign: run.getAttribute('halign') ?? run.getAttribute('justify'),
        ...position,
      });
    };

    // Merge runs *within* each credit into one, marking up mixed styling as literal
    // <em>/<strong> text (stripped back out downstream by `_patterns.stylingMarkup`).
    for (const textBlock of parsed.querySelectorAll('credit')) {
      const originalPage = textBlock.getAttribute('page');
      if (originalPage !== '1') {
        textBlock.setAttribute('page', '1');
        changed = true;
      }

      const runs = [...textBlock.querySelectorAll('credit-words')];
      if (!runs.length) continue;
      for (const run of runs) changed = this._normalizeFontStyling(run) || changed;

      // A text block of one run needs no markup: its styling stays on the element, and
      // Verovio carries it to the <rend> the block is read from.
      if (runs.length > 1) {
        runs[0].textContent = this._normalizeMarkupWhitespace(runs.map(markUpRun).join(''));
        // The merged element now spans runs of mixed styling, so its own attributes can
        // no longer describe them.
        runs[0].setAttribute('font-style', 'normal');
        runs[0].setAttribute('font-weight', 'normal');
        for (const run of runs.slice(1)) run.remove();
        changed = true;
      }

      // The *original* page, before it was forced onto page 1 above. Which MEI
      // container Verovio then buckets the credit into is deliberately not relied on --
      // it splits them by y-position, so two lines of one printed block can land in
      // different containers; _getScoreMetadata reads header and footer together and
      // re-sorts by this position, which makes the split irrelevant.
      setStyle(runs[0], {
        page: Number.parseInt(originalPage) || 1,
        x: numericAttribute(runs[0], 'default-x'),
        y: numericAttribute(runs[0], 'default-y'),
        creditType: this._creditTypes[chChild(textBlock, 'credit-type')?.textContent.trim().toLowerCase()] ?? null,
      });
    }
  }
  
  return changed ? (new XMLSerializer()).serializeToString(parsed) : musicXml;
}

// A non-breaking space: one Verovio keeps at a text's edge (it trims an ordinary one)
const CH_NBSP = '\u00A0';

// Directions written so Verovio draws them as printed (as resource-parser writes its own):
// - A direction's words with `justify` but no `halign` take it as their `halign`: MusicXML's
//   halign defaults to justify, but Verovio reads only halign (a "D.S. al Coda" set flush right
//   against its barline, Finale's 179113 Gethsemane).
// - A dynamic Finale writes as a SMuFL <symbol> among words ("(" mp "second time" ")", CSB 298
//   Prelude in F) becomes a <dynamics> of its own direction-type, which Verovio draws in place.
// - A swing figure after a metronome mark, as Finale writes one (symbols and words, "♫ = ♩ triplet
//   ♪", HHC 1028 This Little Light of Mine) or as resource-parser does (a <metronome> of
//   <metronome-note>s), becomes Unicode in the mark's reading, "(♫ = ♩³♪)", with its playback's
//   <swing>; one with no mark becomes words: Verovio draws neither a tempo's symbols nor
//   <metronome-note>s.
// - Words after a metronome mark go in its <per-minute> ("42–48  Conduct in 2"), as Finale writes
//   them in other files: Verovio draws a tempo's words before its mark, its reading in place.
// - Words meeting another piece of their direction keep one space there, a non-breaking one ("to
//   Coda 𝄌", "(mp second time)"), as resource-parser writes them: Verovio trims an ordinary space at
//   a text's edge, and xml:space="preserve" (which Finale sets) makes Safari keep the SVG's
//   indentation too, so it's dropped. A tempo mark's own spacing is _getScoreMetadata's tempo pass.
// - A segno or coda sign at its measure's start, set on the barline (default-x at or left of it),
//   is offset a beat back: Verovio places a sign by time, at the first note, not by default-x.
// - A direction written twice in one place (the same XML, no note between) is written once: Finale
//   doubles some (HHC 1028 This Little Light of Mine's tempo mark, drawn twice in its PDF too), and
//   Verovio draws each.
ChScore.prototype._optimizeDirections = function (parsed, element) {
  let changed = false;
  const dynamicsOf = { dynamicPiano: 'p', dynamicForte: 'f', dynamicMP: 'mp', dynamicMF: 'mf', dynamicPP: 'pp',
    dynamicFF: 'ff', dynamicPPP: 'ppp', dynamicFFF: 'fff', dynamicFortePiano: 'fp', dynamicSforzando1: 'sf' };
  const timed = new Set(['note', 'backup', 'forward']);  // (What moves a measure's time on)
  // A swing figure's notes as Unicode, by Finale's SMuFL symbol and by MusicXML's <metronome-type>
  const noteOf = { metNoteHalfUp: '𝅗𝅥', metNoteQuarterUp: '♩', metNote8thUp: '♪', metNote16thUp: '𝅘𝅥𝅯', metAugmentationDot: '.' };
  const noteChars = { breve: '𝅜', whole: '𝅝', half: '𝅗𝅥', quarter: '♩', eighth: '♪', '16th': '𝅘𝅥𝅯' };
  const raised = { 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶' };
  // A <metronome> of <metronome-note>s (resource-parser's swing figure) as text: its notes as Unicode, beamed eighths
  // ♫ (sixteenths ♬), a tuplet's number raised after its first note, "=" for its relation
  const noteFigure = figure => {
    const sides = [''];
    const notes = [...figure.children];
    for (let k = 0; k < notes.length; k++) {
      const piece = notes[k];
      if (piece.localName === 'metronome-relation') {
        sides.push('');
        continue;
      }
      if (piece.localName !== 'metronome-note') continue;
      const type = chChild(piece, 'metronome-type')?.textContent.trim();
      const next = notes[k + 1];
      if (chChild(piece, 'metronome-beam')?.textContent.trim() === 'begin' && next?.localName === 'metronome-note'
        && chChild(next, 'metronome-beam')?.textContent.trim() === 'end' && chChild(next, 'metronome-type')?.textContent.trim() === type
        && (type === 'eighth' || type === '16th')) {
        sides[sides.length - 1] += type === 'eighth' ? '♫' : '♬';
        k++;
        continue;
      }
      sides[sides.length - 1] += (noteChars[type] ?? '') + '.'.repeat(chChildren(piece, 'metronome-dot').length);
      const tuplet = chChild(piece, 'metronome-tuplet');
      if (tuplet?.getAttribute('type') === 'start') sides[sides.length - 1] += raised[Number.parseInt(chChild(tuplet, 'actual-notes')?.textContent)] ?? '';
    }
    return sides.join(' = ');
  };
  // A piece of a direction removed, and its direction-type with it once empty
  const removePiece = piece => {
    const type = piece.parentNode;
    piece.remove();
    if (!type.children.length) type.remove();
  };
  // A direction-type split at a child: that child (or what replaces it) and those after it in
  // direction-types of their own, after it
  const splitAt = (child, replacement) => {
    const type = child.parentNode;
    const after = [];
    for (let next = child.nextElementSibling; next; next = next.nextElementSibling) after.push(next);
    const middle = element('direction-type', '');
    middle.appendChild(replacement);
    type.parentNode.insertBefore(middle, type.nextSibling);
    if (after.length) {
      const rest = element('direction-type', '');
      for (const next of after) rest.appendChild(next);
      middle.parentNode.insertBefore(rest, middle.nextSibling);
    }
    removePiece(child);
  };

  // Each direction's fixes
  const fixDirection = direction => {
    // Dynamics written as symbols among words
    for (const symbol of [...direction.querySelectorAll('direction-type > symbol')]) {
      const dynamic = dynamicsOf[symbol.textContent.trim()];
      if (!dynamic) continue;
      const dynamics = element('dynamics', '');
      dynamics.appendChild(element(dynamic, ''));
      splitAt(symbol, dynamics);
      changed = true;
    }

    // A metronome mark's swing figure and words after it, into its reading; a swing figure with no mark, as words
    const metronomes = chChildren(direction, 'direction-type').flatMap(type => chChildren(type, 'metronome'))
      .filter(metronome => metronome.getAttribute('print-object') !== 'no');
    const metronome = metronomes.find(candidate => chChild(candidate, 'per-minute'));
    const perMinute = metronome && chChild(metronome, 'per-minute');
    if (!perMinute) {
      for (const figure of metronomes.filter(candidate => chChild(candidate, 'metronome-note'))) {
        const words = element('words', noteFigure(figure));
        for (const name of ['default-x', 'default-y', 'relative-x', 'relative-y']) {
          if (figure.hasAttribute(name)) words.setAttribute(name, figure.getAttribute(name));
        }
        figure.replaceWith(words);
        changed = true;
      }
    } else {
      const after = [];
      let seen = false;
      for (const piece of direction.querySelectorAll('direction-type > *')) {
        if (piece === metronome) seen = true;
        else if (seen && ['words', 'symbol', 'metronome'].includes(piece.localName)) after.push(piece);
      }
      // The figure: MusicXML's <metronome-note>s (resource-parser's), or Finale's note symbols, "=", "triplet"
      // (its ³), up to the first other words
      const noted = after.find(piece => piece.localName === 'metronome' && chChild(piece, 'metronome-note'));
      let text = noted ? noteFigure(noted) : null, figure = noted ? [noted] : [];
      if (!noted) {
        const sides = [[]];
        let k = 0;
        for (; k < after.length; k++) {
          const piece = after[k], name = piece.textContent.trim();
          if (piece.localName === 'symbol' && (noteOf[name] || /^text(?:BlackNote|Cont)/.test(name))) sides[sides.length - 1].push(name);
          else if (piece.localName === 'words' && name === '=') sides.push([]);
          else if (piece.localName === 'words' && /^(?:triplet|3)$/.test(name)) sides[sides.length - 1].push('³');
          else if (piece.localName !== 'words' || name) break;  // (Not a space)
        }
        const write = notes => notes.some(name => /^text(?:BlackNote|Cont)/.test(name)) && notes.length === 2 ? '♫'
          : notes.map(name => noteOf[name] ?? name).join('');
        if (sides.length === 2 && sides.every(side => side.length)) {
          text = `${write(sides[0])} = ${write(sides[1])}`;
          figure = after.slice(0, k);
        }
      }
      let reading = perMinute.textContent.trim();
      if (text !== null) {
        reading += ` (${text})`;
        if (text.split(' = ').pop().includes('³')) {  // (A triplet: a swing's 2:1)
          let sound = chChild(direction, 'sound');
          if (!sound) direction.appendChild(sound = element('sound', ''));
          if (!chChild(sound, 'swing')) {
            const swing = element('swing', '');
            for (const [name, value] of [['first', '2'], ['second', '1'], ['swing-type', 'eighth']]) swing.appendChild(element(name, value));
            sound.insertBefore(swing, sound.firstChild);
          }
        }
      }
      const words = after.filter(piece => !figure.includes(piece) && piece.localName === 'words' && piece.textContent.trim());
      if (figure.length || words.length) {
        perMinute.textContent = reading + words.map(piece => `  ${piece.textContent.trim()}`).join('');
        for (const piece of [...figure, ...words]) removePiece(piece);
        changed = true;
      }
    }

    // One non-breaking space where words meet another piece (as resource-parser's _spaced), none at the
    // direction's ends, and no xml:space; justify as halign. A space written as words of its own goes on
    // the words after it
    const pieces = [...direction.querySelectorAll('direction-type > *')];
    for (let k = pieces.length - 2; k >= 0; k--) {
      if (pieces[k].localName !== 'words' || pieces[k].textContent.trim() || pieces[k + 1].localName !== 'words') continue;
      pieces[k + 1].textContent = ' ' + pieces[k + 1].textContent.trimStart();
      removePiece(pieces[k]);
      pieces.splice(k, 1);
      changed = true;
    }
    const apart = other => other && (other.localName !== 'words' || !other.textContent.trim());
    pieces.forEach((piece, k) => {
      if (piece.localName !== 'words') return;
      if (piece.hasAttribute('justify') && !piece.hasAttribute('halign')) {
        piece.setAttribute('halign', piece.getAttribute('justify'));
        changed = true;
      }
      // (Beside a sign, dynamic or symbol always; beside other words where a space is written: Finale splits
      // words where their font changes, "2" "박으로"; none inside parentheses, "(mp second time)")
      const text = piece.textContent;
      const spaced = (k > 0 && !/^\s*\)/.test(text) && (/^\s/.test(text) || apart(pieces[k - 1])) ? CH_NBSP : '') + text.trim()
        + (k < pieces.length - 1 && !/\(\s*$/.test(text) && (/\s$/.test(text) || apart(pieces[k + 1])) ? CH_NBSP : '');
      if (spaced !== text || piece.hasAttribute('xml:space')) {
        if (spaced) piece.textContent = spaced;
        piece.removeAttribute('xml:space');
        changed = true;
      }
    });
  };

  // One walk: each part's measures, its divisions and time as they go (a beat, for a sign on its barline); in each
  // measure a direction written twice in one place written once (compared in full only where a cheap key matches:
  // rare), then each direction fixed, a segno or coda before its first note set on its barline
  const serializer = new XMLSerializer();
  for (const part of parsed.querySelectorAll('part')) {
    let divisions = 1, beatType = 4;
    for (const measure of chChildren(part, 'measure')) {
      let seen = new Map();
      for (const child of [...measure.children]) {
        if (timed.has(child.localName)) seen = new Map();
        if (child.localName !== 'direction') continue;
        const key = `${child.children.length}|${child.textContent}`;
        const twin = seen.get(key);
        if (twin && serializer.serializeToString(twin) === serializer.serializeToString(child)) {
          child.remove();
          changed = true;
        } else if (!twin) {
          seen.set(key, child);
        }
      }
      let started = false;
      for (const child of measure.children) {  // (Live: nothing here adds or removes a measure's children)
        if (child.localName === 'attributes') {
          divisions = Number.parseFloat(chChild(child, 'divisions')?.textContent) || divisions;
          beatType = Number.parseFloat(chChild(child, 'time') && chChild(chChild(child, 'time'), 'beat-type')?.textContent) || beatType;
        }
        if (timed.has(child.localName)) started = true;
        if (child.localName !== 'direction') continue;
        fixDirection(child);
        // A segno or coda sign on its barline (default-x at or left of it), before the first note: a beat back
        if (started || chChild(child, 'offset')) continue;
        const sign = child.querySelector('direction-type > segno, direction-type > coda');
        if (!sign || child.querySelector('direction-type > words')) continue;
        const x = Number.parseFloat(sign.getAttribute('default-x') ?? '0');
        if (Number.isNaN(x) || x > 10) continue;
        const offset = element('offset', String(-Math.round(divisions * 4 / beatType)));
        const types = chChildren(child, 'direction-type');
        child.insertBefore(offset, types[types.length - 1].nextSibling);
        changed = true;
      }
    }
  }
  return changed;
};

// A MusicXML element's own children of one name -- <lyric> holds a <text>, and <note> a
// <duration>, so a descendant search would read a note's lyric text as the note's own.
// The first such child, where only one is wanted -- no array built for the lookup.
function chChild(element, name) {
  for (const child of element.children) if (child.localName === name) return child;
  return null;
}
function chChildren(element, name) {
  return [...element.children].filter(child => child.localName === name);
}
const CH_VOICE_OF = (note) => chChild(note, 'voice')?.textContent.trim() ?? '1';

// Restore the top-down numbering of two voices sharing a staff, where one measure is written
// the other way round from the measures around it (see _optimizeMusicXml).
ChScore.prototype._renumberFlippedVoices = function (parsed) {
  // Which way round a measure's first two voices are written, as far as its stems say
  const voiceOrder = (measure) => {
    const stems = { 1: new Set(), 2: new Set() };
    for (const note of measure.querySelectorAll('note')) {
      const stem = chChild(note, 'stem')?.textContent.trim();
      if (stem) stems[CH_VOICE_OF(note)]?.add(stem);
    }
    const written = (voice, direction) => stems[voice].size === 1 && stems[voice].has(direction);
    if (written(1, 'up') && written(2, 'down')) return 'normal';
    if (written(1, 'down') && written(2, 'up')) return 'inverted';
    return null;
  };

  let changed = false;
  for (const part of parsed.querySelectorAll('part')) {
    const measures = [...part.querySelectorAll('measure')];
    const orders = measures.map(voiceOrder);
    // The nearest measure either side that says anything at all about its ordering
    const neighbor = (index, step) => {
      for (let i = index + step; i >= 0 && i < orders.length; i += step) if (orders[i]) return orders[i];
      return null;
    };

    for (const [index, order] of orders.entries()) {
      if (order !== 'inverted' || neighbor(index, -1) !== 'normal' || neighbor(index, 1) !== 'normal') continue;
      const notes = [...measures[index].querySelectorAll('note')]
        .filter(note => ['1', '2'].includes(CH_VOICE_OF(note)));
      // A chorded voice carries two parts rather than one line, so it is not half of a
      // swapped pair: a stem-down chord beneath a stem-up descant is written that way.
      if (notes.some(note => chChild(note, 'chord'))) continue;
      for (const note of notes) {
        const voice = chChild(note, 'voice');
        voice.textContent = voice.textContent.trim() === '1' ? '2' : '1';
      }
      changed = true;
    }
  }
  return changed;
}

// A mark given a lyric element of its own on a note that already has one: French sets a space
// before "!" and ";", and Russian opens a line with a dash, both hung on the note as a second
// <lyric> of the same number. MusicXML doesn't say how to read two of one number on one note,
// and only one of them survives, so the syllable beside the mark was being lost.
//
// Joined only where one of the two carries no letters at all -- that is typography, the way a
// typed hyphen or a spacing elision is. Two real syllables are left alone, since which of them
// to keep is a different question.
ChScore.prototype._mergeMarkOnlyLyrics = function (parsed) {
  const letters = this._patterns.letterOrNumber;
  const textOf = (lyric) => Array.from(lyric.querySelectorAll('text'))
    .map(text => text.textContent ?? '').join('');

  let changed = false;
  for (const note of parsed.querySelectorAll('note')) {
    const lyricsWithText = Array.from(note.children)
      .filter(child => child.localName === 'lyric' && textOf(child).trim());

    for (const lyrics of this._groupBy(lyricsWithText,
      lyric => lyric.getAttribute('number') ?? '1').values()) {
      if (lyrics.length < 2) continue;
      const syllables = lyrics.filter(lyric => letters.test(textOf(lyric)));
      // Two syllables on one number is the different question; none is a note of marks alone
      if (syllables.length !== 1) continue;

      const syllable = syllables[0];
      const texts = Array.from(syllable.querySelectorAll('text'));
      if (texts.length === 0) continue;
      for (const mark of lyrics) {
        if (mark === syllable) continue;
        const before = lyrics.indexOf(mark) < lyrics.indexOf(syllable);
        const target = before ? texts[0] : texts.at(-1);
        const markText = textOf(mark).trim();
        target.textContent = before
          ? `${markText} ${target.textContent ?? ''}`
          : `${target.textContent ?? ''} ${markText}`;
        // An extender belongs to the note, not to the element it was written on
        for (const extend of Array.from(mark.querySelectorAll('extend'))) syllable.appendChild(extend);
        mark.remove();
        changed = true;
      }
    }
  }
  return changed;
}

// A hyphen typed into the lyrics rather than left to the engraver: a syllable at the end of a
// repeat ending printed "a-", so the reader can see the word carries on into the other ending,
// written as <syllabic>end</syllabic><text>a</text> plus elided empty syllables holding a lone
// "-". MusicXML says "the word continues" with <syllabic>, which is what becomes @wordpos, so
// read literally the word ends here -- "Gethsemane." comes out "Gethsema ne." The hyphen is
// dropped and the syllable it was hung on says the word continues.
ChScore.prototype._normalizeTypedHyphens = function (parsed) {
  const hyphens = new RegExp(`^[${this._hyphenCharacters}\\s]+$`);
  const trailing = new RegExp(`[${this._hyphenCharacters}]+$`);
  let changed = false;

  for (const lyric of parsed.querySelectorAll('lyric')) {
    const texts = Array.from(lyric.querySelectorAll('text'));
    if (texts.length === 0) continue;

    // The last one that says anything. Everything after it is the hyphen and the empty
    // elided syllables an engraver hangs it on, which carry no word of their own.
    const saysNothing = (text) => {
      const content = (text.textContent ?? '').trim();
      return content === '' || hyphens.test(content);
    };
    let last = texts.length - 1;
    while (last >= 0 && saysNothing(texts[last])) last -= 1;
    const typed = last < texts.length - 1
      || trailing.test((texts[texts.length - 1].textContent ?? '').trimEnd());
    if (last < 0 || !typed) continue;

    // Everything after the last real syllable, its <elision> and <syllabic> included
    let node = texts[last].nextSibling;
    while (node) {
      const next = node.nextSibling;
      node.remove();
      node = next;
    }
    const text = texts[last];
    const withoutHyphen = (text.textContent ?? '').trimEnd().replace(trailing, '');
    if (withoutHyphen !== text.textContent) text.textContent = withoutHyphen;

    // And the syllable says what the hyphen was drawn to say
    const syllabic = text.previousElementSibling?.nodeName === 'syllabic'
      ? text.previousElementSibling : null;
    const continues = syllabic?.textContent === 'begin' || syllabic?.textContent === 'middle';
    if (!continues) {
      const opens = !syllabic || syllabic.textContent === 'single';
      if (syllabic) {
        syllabic.textContent = opens ? 'begin' : 'middle';
      } else {
        const element = parsed.createElement('syllabic');
        element.textContent = 'begin';
        text.parentNode.insertBefore(element, text);
      }
    }
    changed = true;
  }
  return changed;
}

// Where the melody holds a note with no words of its own and the voice below it moves, that
// voice is singing the melody's words ("may rest, may rest" in "Come unto Jesus"). Put them
// on the melody's own note, so everything downstream reads the melody and finds them there.
// Each guard below names the score that needs it.
ChScore.prototype._moveHeldMelodyLyrics = function (parsed) {
  const sungText = (lyric) => chChildren(lyric, 'text').map(text => text.textContent).join('').trim();
  const numberOf = (lyric) => lyric.getAttribute('number');
  const staffOf = (note) => chChild(note, 'staff')?.textContent.trim() ?? '1';
  let changed = false;

  // Only the parts where a voice below the first sings -- 14 scores in 1,378 have one at all,
  // and this is what keeps the timeline below off every other score
  const partsWithLowerVoiceLyrics = new Set([...parsed.querySelectorAll('note > lyric')]
    .map(lyric => lyric.parentElement)
    .filter(note => CH_VOICE_OF(note) !== '1')
    .map(note => note.closest('part')));

  for (const part of partsWithLowerVoiceLyrics) {
    // Every note on one timeline per staff, in divisions, so a run can cross a barline.
    // <backup>/<forward> move the cursor; a chord's notes share the onset that opened it.
    const byStaff = new Map();
    let measureStart = 0;
    for (const measure of part.querySelectorAll('measure')) {
      let cursor = 0, onset = 0, length = 0;
      for (const child of measure.children) {
        const duration = Number.parseInt(chChild(child, 'duration')?.textContent) || 0;
        if (child.localName === 'backup') cursor -= duration;
        else if (child.localName === 'forward') cursor += duration;
        else if (child.localName === 'note') {
          if (!chChild(child, 'chord')) { onset = cursor; cursor += duration; }
          const staff = staffOf(child);
          if (!byStaff.has(staff)) byStaff.set(staff, []);
          byStaff.get(staff).push({ note: child, onset: measureStart + onset });
        }
        length = Math.max(length, cursor);
      }
      measureStart += length;
    }

    for (const entries of byStaff.values()) {
      entries.sort((a, b) => a.onset - b.onset);
      const melodyNotes = new Map();
      for (const { note, onset } of entries) {
        if (CH_VOICE_OF(note) !== '1' || chChild(note, 'rest')) continue;
        if (chChildren(note, 'tie').some(tie => tie.getAttribute('type') === 'stop')) continue;
        if (!melodyNotes.has(onset)) melodyNotes.set(onset, note);
      }

      // Per lyric line: the last word it carried, and whether its run below the melody is
      // being taken
      const previous = new Map();
      const runs = new Map();
      let melodyLines = new Set();

      for (const { note, onset } of entries) {
        const lyrics = chChildren(note, 'lyric').filter(sungText);
        const isMelody = CH_VOICE_OF(note) === '1';
        if (isMelody && lyrics.length) melodyLines = new Set(lyrics.map(numberOf));

        for (const lyric of lyrics) {
          const number = numberOf(lyric);
          if (isMelody) {
            previous.set(number, lyric);
            runs.delete(number);
            continue;
          }
          // A word printed in parentheses is an aside the engraving has already marked as
          // another voice's ("(I'm gonna live)", "(Were you there?)"), whatever it lines up
          // with. Either bracket marks the word: they open and close on different syllables,
          // and a closing one can carry punctuation after it ("an y where).").
          const text = sungText(lyric);
          if (text.includes('(') || text.includes(')')) continue;
          const target = melodyNotes.get(onset);
          const held = Boolean(target)
            && !chChildren(target, 'lyric').some(other => numberOf(other) === number);
          // Answered on the run's first word, and only for a line the melody is mid-way
          // through: a run opening where the melody is mid-word is that voice singing its own
          // line ("(Were you there?)"), and a line the melody is not singing is that voice's
          // own ("Come home!", engraved as line 2 against a chorus the melody sings on line 1)
          if (!runs.has(number)) runs.set(number, held && melodyLines.has(number));
          if (!runs.get(number) || !held) continue;

          // The voice sings the word again as it finishes, and it is sung once -- the
          // repeat stays where it is engraved, on the voice that sings it
          const last = previous.get(number);
          if (last && this._foldWord(sungText(last)) === this._foldWord(sungText(lyric))) continue;
          const below = chChildren(target, 'lyric')
            .find(other => Number.parseInt(numberOf(other)) > Number.parseInt(number));
          target.insertBefore(lyric, below ?? null);
          previous.set(number, lyric);
          changed = true;
        }
      }
    }
  }
  return changed;
}

// Get metadata from the MEI fileDesc, pgHead, and pgFoot elements
ChScore.prototype._getScoreMetadata = function (meiParsed, scoreId, lang) {

  // Styling that stayed on the element rather than being marked up before conversion
  // (see _optimizeMusicXml): a text block styled as a whole, or a nested <rend> of
  // MEI-native input.
  const styleText = (text, rend) => {
    if (!text) return text;
    if (rend.getAttribute('fontweight') === 'bold') text = `<strong>${text}</strong>`;
    if (rend.getAttribute('fontstyle') === 'italic') text = `<em>${text}</em>`;
    return text;
  }

  // <lb> is a line break; other elements (<rend>, <ref>, ...) only wrap text
  const getText = (element) => {
    if (!element) return '';
    let text = '';
    for (const node of element.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) text += node.textContent;
      else if (node.nodeName === 'lb') text += '\n';
      else if (node.nodeName === 'rend') text += styleText(getText(node), node);
      else text += getText(node);
    }
    return this._cleanBlockWhitespace(text);
  }

  // A text block is where a blank line marks a real break within one credit's printed
  // text; a single '\n' is just another line of the same block.
  const textBlockPieces = text => text.split(/\n\s*\n/);

  // Pieces split from the same <rend> (the same original credit) share a group, so a
  // stanza-classified piece can pull its siblings along later (see groupsWithVerseMarker).
  let groupCounter = 0;
  // Same-text credits are matched to their styles in order of appearance
  const styleUses = new Map();
  const getTextBlocks = (containerName) => {
    const blocks = [];
    for (const container of meiParsed.querySelectorAll(containerName)) {
      for (const rend of container.querySelectorAll(':scope > rend')) {
        const text = getText(rend);
        if (!text) continue;
        const html = text.split('\n').map(line => styleText(line, rend)).join('\n');
        const textPieces = textBlockPieces(text);
        const htmlPieces = textBlockPieces(html);
        const group = groupCounter++;
        // Styling can run across the blank line between pieces ("<em>Optional verse:" ending one,
        // "(Child)</em> Mother, tell me..." opening the next), so each piece closes what it
        // leaves open and the next opens it again
        let open = [];
        textPieces.forEach((textPiece, i) => {
          const htmlPiece = htmlPieces[i] ?? textPiece;
          const unclosed = [...open];
          for (const [, closing, tag] of htmlPiece.matchAll(/<(\/?)(em|strong)>/g)) {
            if (!closing) unclosed.push(tag);
            else if (unclosed.includes(tag)) unclosed.splice(unclosed.lastIndexOf(tag), 1);
          }
          const balanced = open.map(tag => `<${tag}>`).join('') + htmlPiece
            + [...unclosed].reverse().map(tag => `</${tag}>`).join('');
          open = unclosed;
          const styles = this._textBlockStyles?.get(htmlPiece);
          const use = styleUses.get(htmlPiece) ?? 0;
          styleUses.set(htmlPiece, use + 1);
          const textBlockStyle = styles?.[Math.min(use, styles.length - 1)];
          blocks.push({
            html: balanced,
            text: textPiece.replace(this._patterns.stylingMarkup, ''),
            halign: textBlockStyle?.halign ?? rend.getAttribute('halign'),
            valign: rend.getAttribute('valign'),
            fontFamily: textBlockStyle?.fontFamily ?? rend.getAttribute('fontfam') ?? null,
            fontSize: textBlockStyle?.fontSize ?? rend.getAttribute('fontsize') ?? null,
            y: textBlockStyle?.y ?? null,
            page: textBlockStyle?.page ?? 1,
            x: textBlockStyle?.x ?? null,
            elementId: rend.getAttribute('xml:id'),
            group: group,
            type: textBlockStyle?.creditType ?? null,
          });
        });
      }
    }
    return blocks;
  }

  const contributors = [];
  for (const persName of meiParsed.querySelectorAll('fileDesc respStmt persName')) {
    const name = getText(persName);
    if (name) contributors.push({ role: persName.getAttribute('role'), name: name });
  }

  const date = meiParsed.querySelector('fileDesc pubStmt date');
  // pgHead/pgFoot concatenation is container order, not reading order, so sort by true
  // page/row/column position instead. Two blocks printed side by side rarely land at
  // *exactly* the same y, so treat anything within `_sameRowTolerance` as one row and
  // break the tie by x (left to right); beyond that, y wins outright.
  const textBlocks = getTextBlocks('pgHead').concat(getTextBlocks('pgFoot'))
    .sort((a, b) => {
      if (a.page !== b.page) return a.page - b.page;
      if (Math.abs(a.y - b.y) <= this._sameRowTolerance) return a.x - b.x;
      return b.y - a.y;
    });

  const isCapoBlock = block => this._patterns.capoMark.test(block.text.trim());
  const isNumberBlock = block => this._patterns.standaloneNumber.test(block.text.trim()) && Number.parseInt(block.text) > 0;
  const isFootnoteBlock = block => block.text.trimStart().startsWith('*');
  // A phrase ending in a separator is a credit's label ("Paroles :"), read only where it opens
  // a line: a verse can sing "ses paroles: j'en ai tant besoin" without being a credit. Any
  // other phrase is read wherever it is printed. Sorted once here rather than per block.
  const attributionWords = [...this._attributionWords._any, ...(this._attributionWords[lang] ?? [])];
  const attributionLabels = attributionWords.filter(phrase => this._patterns.creditLabel.test(phrase));
  const attributionPhrases = attributionWords.filter(phrase => !this._patterns.creditLabel.test(phrase));

  // A credit printing a footnote above its attributions arrives as one block where the engraving
  // wrote no blank line between them ("Latter-day Prophets", 1989 CSB), and the leading '*' would
  // type the attributions as footnote too. Split at the first line opening with a credit label so
  // each half is classified as what it is; a footnote with nothing under it is left whole.
  const opensWithCreditLabel = (line) => {
    const opening = line.toLowerCase().replace(this._patterns.separatorSpacing, '$1').trimStart();
    return attributionLabels.some(label => opening.startsWith(label));
  };
  for (let index = textBlocks.length - 1; index >= 0; index--) {
    const block = textBlocks[index];
    if (!isFootnoteBlock(block)) continue;
    const lines = block.text.split('\n');
    const htmlLines = block.html.split('\n');
    // Never the first line: that one is the footnote the '*' opened
    const at = lines.findIndex((line, line1) => line1 > 0 && opensWithCreditLabel(line));
    if (at < 1 || htmlLines.length !== lines.length) continue;
    // Styling can run across the line the split falls on, so the footnote closes what it leaves
    // open and the attributions open it again
    const headHtml = htmlLines.slice(0, at).join('\n');
    const open = [];
    for (const [, closing, tag] of headHtml.matchAll(/<(\/?)(em|strong)>/g)) {
      if (!closing) open.push(tag);
      else if (open.includes(tag)) open.splice(open.lastIndexOf(tag), 1);
    }
    textBlocks.splice(index, 1,
      { ...block, text: lines.slice(0, at).join('\n'),
        html: headHtml + [...open].reverse().map(tag => `</${tag}>`).join('') },
      { ...block, text: lines.slice(at).join('\n'),
        html: open.map(tag => `<${tag}>`).join('') + htmlLines.slice(at).join('\n') });
  }
  const looksLikeAttributions = block => {
    if (contributors.some(({ name }) => name && block.text.includes(name))) return true;
    // French and Spanish typography puts a space before a colon ("Paroles : ..."), so
    // it comes off here rather than being listed as a second spelling of every phrase.
    const lowerText = block.text.toLowerCase().replace(this._patterns.separatorSpacing, '$1');
    // Whitespace flattened, so a rights notice matches across the line it is wrapped at
    const unwrapped = lowerText.replace(/\s+/g, ' ');
    return attributionPhrases.some(phrase => unwrapped.includes(phrase))
      || lowerText.split('\n').some(line => {
        const opening = line.trimStart();
        return attributionLabels.some(label => opening.startsWith(label));
      });
  };

  // A block naming a marker anywhere counts as a stanza in full, not just the piece the
  // marker itself sits in (see groupsWithVerseMarker), and a repeated line marks a
  // stanza even with no other signal. Both need the whole pool seen first, so this runs
  // as its own pass before classification.
  const looksLikeVerseMarker = block => this._patterns.verseMarker.test(block.text);
  const lineCounts = new Map();
  const groupsWithVerseMarker = new Set();
  // Set as prose, wrapped to the width of the page rather than to the tune, so two sung lines
  // arrive as one printed line. Its words are the verse's; its line endings are the column's.
  const wrapped = new Set();
  for (const block of textBlocks) {
    const lines = block.text.split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed) lineCounts.set(trimmed, (lineCounts.get(trimmed) ?? 0) + 1);
    }
    if (looksLikeVerseMarker(block)) groupsWithVerseMarker.add(block.group);
    if (lines.some(line => line.length > this._longLineThreshold)) wrapped.add(block);
  }
  // Who sings, as the score labels its staves ("(Child)", "(Mother)")
  const speakerLabels = new Set(Array.from(meiParsed.querySelectorAll('dir'), dir => dir.textContent.trim())
    .filter(text => /^\([^()]+\)$/.test(text)));
  const looksLikeStanza = block => {
    const lines = block.text.split('\n');
    // A block that names its own verse is a stanza whatever its lines measure: the long-line
    // guard is there to keep performance notes out, and a wrapped verse trips it.
    if (looksLikeVerseMarker(block)) return true;
    if (wrapped.has(block)) return false;
    if (groupsWithVerseMarker.has(block.group)) return true;
    if (lines.length < 2) return false;
    // One the score's own speakers open is that speaker's verse ("Mother, Tell Me the Story"
    // prints "(Child) Mother, tell me of Jesus..." under the music)
    if (speakerLabels.has(lines[0].trim().match(/^\([^()]+\)/)?.[0])) return true;
    return lines.some(line => lineCounts.get(line.trim()) > 1);
  };

  // Classify every text block, most literal/narrow match first: capo and number
  // markings, then footnotes, then attributions, then stanzas. Nothing left
  // unmatched stays `null` (ambiguous) rather than guessing.
  // A block whose credit names its type (resource-parser's MusicXML: title, number, stanza, ...)
  // keeps it; the rest are classified as before.
  for (const block of textBlocks) {
    if (!block.type) {
      if (isCapoBlock(block)) block.type = 'capo';
      else if (isNumberBlock(block)) block.type = 'number';
      else if (isFootnoteBlock(block)) block.type = 'footnote';
      else if (looksLikeAttributions(block)) block.type = 'attribution';
      else if (looksLikeStanza(block)) block.type = 'stanza';
    }
    // Reported, so _printedStanzaLines can leave a wrapped stanza's line endings out of where
    // the music divides
    if (block.type === 'stanza') block.wrapped = wrapped.has(block);
  }

  // Title is the largest centered heading among what's left unclassified (metadata
  // title fields are sometimes empty or outdated); centered blocks above/below it are
  // a supertitle/subtitle. Restricted to the title's own page, or a centered aside
  // printed at the top of a later page (e.g. "Optional verses for ...:") reads as a
  // subtitle candidate too.
  // A title the score types itself (its <credit-type>, as Finale's exports and resource-parser's
  // write it) is the title, and the centered blocks around it are guessed as usual.
  const typedTitle = textBlocks.find(block => block.type === 'title');
  const titlePage = typedTitle?.page ?? Math.min(...textBlocks.map(block => block.page));
  const headings = textBlocks.filter(block => (block.type === null || block === typedTitle) && block.halign === 'center' && block.page === titlePage);
  const sizes = headings.map(block => Number.parseFloat(block.fontSize));
  const largest = Math.max(...sizes.filter(size => !Number.isNaN(size)));
  const guessedIndex = sizes.some(size => !Number.isNaN(size)) ? sizes.indexOf(largest) : headings.findIndex(block => !block.html.includes('\n'));
  const titleIndex = typedTitle ? headings.indexOf(typedTitle) : guessedIndex;
  const printedTitle = headings[titleIndex] ?? typedTitle;
  if (titleIndex !== -1) {
    printedTitle.type = 'title';
    // Multi-line stays `null` rather than 'supertitle'/'subtitle' -- reads like a
    // lyrics/credits block, not a subheading.
    for (const block of headings.slice(0, titleIndex)) {
      if (!block.html.includes('\n')) block.type = 'supertitle';
    }
    for (const block of headings.slice(titleIndex + 1)) {
      if (!block.html.includes('\n')) block.type = 'subtitle';
    }
  }

  // Anything still unclaimed (a scripture reference, a performance note, an
  // unrecognized aside) becomes a footnote rather than staying ambiguous.
  for (const block of textBlocks) {
    if (block.type === null) block.type = 'footnote';
  }

  // Column reading order (finish one column top to bottom before starting the next),
  // for a group whose blocks are otherwise in row order. A short column beside a taller
  // one interleaves under row order: in do-as-im-doing.mxl a two-block left column sits
  // beside a single-block right one, so by row the right block lands *between* the left
  // column's two, instead of after them.
  const columnOrder = blocks => {
    const ordered = [];
    const byPage = this._groupBy(blocks, block => block.page);
    for (const page of [...byPage.keys()].sort((a, b) => a - b)) {
      const columns = [];
      for (const block of byPage.get(page).sort((a, b) => a.x - b.x)) {
        const column = columns.find(col => Math.abs(col[0].x - block.x) <= this._sameColumnTolerance);
        if (column) column.push(block); else columns.push([block]);
      }
      for (const column of columns) column.sort((a, b) => b.y - a.y);
      ordered.push(...columns.flat());
    }
    return ordered;
  };

  // Footnotes and attributions sort to the end (footnotes first) regardless of where
  // they printed -- both read like an aside wherever they sit. Everything else keeps
  // the reading order established above.
  const orderedTextBlocks = [
    ...textBlocks.filter(block => block.type !== 'footnote' && block.type !== 'attribution'),
    ...columnOrder(textBlocks.filter(block => block.type === 'footnote')),
    ...columnOrder(textBlocks.filter(block => block.type === 'attribution')),
  ];

  return {
    scoreId: scoreId,
    lang: lang,
    title: printedTitle?.html ?? (getText(meiParsed.querySelector('fileDesc titleStmt title')) || null),
    contributors: contributors,
    date: date ? (date.getAttribute('isodate') ?? getText(date)) : null,
    distributor: getText(meiParsed.querySelector('fileDesc pubStmt distributor')) || null,
    availability: getText(meiParsed.querySelector('fileDesc pubStmt availability')) || null,
    textBlocks: orderedTextBlocks,
  };
}

// Extract MusicXML from compressed MXL file so it can be processed before feeding it into Verovio
ChScore.prototype._unzipMusicXml = async function (arrayBuffer) {
  if (typeof DecompressionStream === 'undefined' || typeof Response === 'undefined') return null;

  const CENTRAL_DIRECTORY_END = 0x06054b50;
  const CENTRAL_DIRECTORY_ENTRY = 0x02014b50;
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);
  const decoder = new TextDecoder();

  // Entries are listed in the central directory, which is found through the end-of-central-directory record at the end of the file (after any comment)
  let directoryEnd = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 22 - 0xffff); offset--) {
    if (view.getUint32(offset, true) === CENTRAL_DIRECTORY_END) { directoryEnd = offset; break; }
  }
  if (directoryEnd === -1) return null;

  const entryCount = view.getUint16(directoryEnd + 10, true);
  let entryOffset = view.getUint32(directoryEnd + 16, true);
  for (let entry = 0; entry < entryCount; entry++) {
    if (view.getUint32(entryOffset, true) !== CENTRAL_DIRECTORY_ENTRY) return null;
    const method = view.getUint16(entryOffset + 10, true);
    const compressedSize = view.getUint32(entryOffset + 20, true);
    const nameLength = view.getUint16(entryOffset + 28, true);
    const extraLength = view.getUint16(entryOffset + 30, true);
    const commentLength = view.getUint16(entryOffset + 32, true);
    const localOffset = view.getUint32(entryOffset + 42, true);
    const name = decoder.decode(bytes.subarray(entryOffset + 46, entryOffset + 46 + nameLength));
    entryOffset += 46 + nameLength + extraLength + commentLength;

    // Skip META-INF and other non-MusicXML files
    if (name.startsWith('META-INF') || !/\.(musicxml|xml)$/i.test(name)) continue;

    // Sizes in the local header can be zeroed out, so use the central directory's
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = bytes.subarray(dataOffset, dataOffset + compressedSize);

    if (method === 0) return decoder.decode(compressed); // stored
    if (method !== 8) return null; // MXL writers only ever deflate
    const inflated = new Response(compressed).body.pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(inflated).text();
  }

  return null;
}

ChScore.prototype._parseAndAnnotateMei = function (scoreId, lang) {
  this._scoreData.meiParsed = (new DOMParser()).parseFromString(this._scoreData.meiStringOriginal, 'text/xml');
  this._scoreData.scoreMetadata = this._getScoreMetadata(this._scoreData.meiParsed, scoreId, lang);

  /********** Clean up the MEI document **********/

  // Replace page breaks with system breaks
  // When printing, Verovio page height options are set so that each system is drawn as a separate SVG element. This allows the sheet music to flow between pages more cleanly. However, when Verovio is set to respect encoded page and system breaks, page height options are ignored. Replacing page breaks with system breaks allows the page height options for printing to work as expected.
  const pageBreaks = this._scoreData.meiParsed.querySelectorAll('pb');
  for (const pageBreak of pageBreaks) {
    const systemBreak = this._createMeiElement(this._scoreData.meiParsed, 'sb');
    Array.from(pageBreak.attributes).forEach(attribute => systemBreak.setAttribute(attribute.name, attribute.value));
    pageBreak.parentNode.replaceChild(systemBreak, pageBreak);
  }

  // Normalize layers (layers in each staff should be numbered starting at 1). Layer numbers are used when calculating which part a note belongs to. Example of a song that needs normalization: "Our Hearts Are Turning" (SingPraises.net Collection) (MusicXML exported from MuseScore; the second staff has layer numbers 5 and 6).
  const hasSuspiciousLayerNumbers = this._scoreData.meiParsed.querySelector('layer:not([n="1"], [n="2"])');
  if (hasSuspiciousLayerNumbers) {
    // One walk over the layers, bucketed by the staff holding them, rather than a
    // document query per staff
    const layersByStaffAndNumber = new Map();
    for (const layer of this._scoreData.meiParsed.querySelectorAll('staff layer')) {
      const staffNumber = Number.parseInt(layer.closest('staff').getAttribute('n'));
      if (!layersByStaffAndNumber.has(staffNumber)) layersByStaffAndNumber.set(staffNumber, {});
      const layersByNumber = layersByStaffAndNumber.get(staffNumber);
      const layerNumber = Number.parseInt(layer.getAttribute('n'));
      if (!Object.hasOwn(layersByNumber, layerNumber)) layersByNumber[layerNumber] = [];
      layersByNumber[layerNumber].push(layer);
    }
    for (const staff of this._scoreData.meiParsed.querySelectorAll('staffDef')) {
      const staffNumber = Number.parseInt(staff.getAttribute('n'));
      const layersByNumber = layersByStaffAndNumber.get(staffNumber) ?? {};
      const staffLayerNumbers = Object.keys(layersByNumber).map(Number).sort((a, b) => a - b);
      for (let sn = 0; sn < staffLayerNumbers.length; sn++) {
        if (staffLayerNumbers[sn] !== sn + 1) {
          for (const layer of layersByNumber[staffLayerNumbers[sn]]) layer.setAttribute('n', sn + 1);
        }
      }
    }
  }

  // Get tied notes (tied notes are combined to a single note in MIDI)
  const tiedNotes = {}
  for (const tie of this._scoreData.meiParsed.querySelectorAll('tie')) {
    const startNoteId = (tie.getAttribute('startid') ?? '').substring(1);
    const endNoteId = (tie.getAttribute('endid') ?? '').substring(1);
    if (startNoteId && endNoteId) tiedNotes[startNoteId] = endNoteId;
  }

  // Improve appearance of tempo and mood
  const tempoElements = this._scoreData.meiParsed.querySelectorAll('tempo');
  for (const tempoElement of tempoElements) {
    for (const tempoRend of tempoElement.querySelectorAll('rend')) {
      // Add space around SMuFL glyphs (tempo note)
      if (tempoRend.getAttribute('glyph.auth') === 'smufl') {
        tempoRend.insertAdjacentText('beforebegin', CH_NBSP);
      // Normalize whitespace around mood (example: various songs in 1985 Hymns): its edges trimmed (the
      // space beside a note glyph is the one put before the glyph above)
      } else {
        tempoRend.removeAttribute('xml:space');
        tempoRend.textContent = tempoRend.textContent.trim();
      }
    }
  }
  this._scoreData.tempos = this._normalizeTempos(tempoElements);

  // Rendered from the score as loaded, which nothing in this function changes, so it serves
  // both the syllables injected here and the chord positions annotated further down
  const vrvTimemap = this._vrvToolkit.renderToTimemap({ includeRests: true, includeMeasures: true, });

  // Before anything reads the lyrics, so injected syllables are treated like engraved ones
  // from here on: verse numbers, melisma ends, melody detection and sections
  this._injectSyllables(vrvTimemap);

  // Correct syllables that carry a verse number before anything reads them, starting
  // with the syllable text gathered below. Help text is marked first, so a lyric line
  // that isn't sung doesn't count as one when the numbers are read.
  this._normalizeLyricElements(this._scoreData.meiParsed);


  /********** Read notes, rests and measures **********/

  // Gather information about each note and rest
  this._scoreData.notesAndRestsById = {}
  const tiedNoteEndIds = new Set(Object.values(tiedNotes));
  // [*|id] is a superset of note/rest, so the same walk builds the id index used later
  const elementsById = new Map();
  for (const meiElement of this._scoreData.meiParsed.querySelectorAll('[*|id]')) {
    const elementId = meiElement.getAttribute('xml:id');
    elementsById.set(elementId, meiElement);
    if (!meiElement.matches('note, rest')) continue;
    // Single traversal of the note's ancestors instead of separate closest() calls, for efficiency
    let meiChordElement = null;
    let meiLayerElement = null;
    let meiStaffElement = null;
    for (let ancestor = meiElement.parentElement; ancestor; ancestor = ancestor.parentElement) {
      switch (ancestor.tagName) {
        case 'chord': meiChordElement ??= ancestor; break;
        case 'layer': meiLayerElement = ancestor; break;
        case 'staff': meiStaffElement = ancestor; break;
      }
      if (meiLayerElement && meiStaffElement) break;
    }
    const isTiedNote = tiedNoteEndIds.has(elementId);
    const isRest = meiElement.matches('rest');
    const isCue = meiElement.getAttribute('cue') === 'true';

    // Anything kept here outlives this function, so it holds data or ids. meiElement and
    // meiChordElement are the exception: they are handles into meiParsedComplete, not the
    // live meiParsed, which _updateMei replaces with a clone. Resolve against meiParsed by
    // elementId if you need the drawn node.
    this._scoreData.notesAndRestsById[elementId] = {
      elementId: elementId,
      meiElement: meiElement,
      meiChordElement: meiChordElement,
      pitch: isRest ? undefined : this._getMeiPitch(meiElement), // _getMeiPitch is undefined for a rest anyway
      staffNumber: Number.parseInt(meiStaffElement.getAttribute('n')),
      layerNumber: Number.parseInt(meiLayerElement.getAttribute('n')),
      tiedNoteId: tiedNotes[elementId] ?? null,
      isTiedNote: isTiedNote,
      isRest: isRest,
      isCue: isCue,
      // Cue notes deliberately still count as audible: Verovio renders them into its MIDI,
      // and _loadMidi aligns by matching audible chord positions against MIDI note starts.
      // Excluding them breaks that match ("What God Calls Us To", "Close as a Quiet Prayer").
      isAudible: !(isRest || isTiedNote),
      partIds: [], // Added later
      staffPartIndex: null, // Added later
      expandedChordPositions: [], // Added later
      isMelody: null, // Added later
      startQ: null, // Added later. Q = time in quarter notes.
      endQ: null, // Added later
      durationQ: null, // Added later
      chordPosition: null, // Added later
    }
  }

  // Change cue notes to regular notes so they appear at regular size. Runs after the note
  // records above, which read @cue while it is still there to set isCue.
  for (const meiElement of this._scoreData.meiParsed.querySelectorAll('[cue="true"]')) meiElement.removeAttribute('cue');

  // Get measure info. A <measure> is a sub-measure: a measure is sometimes written in more
  // than one of them, and _finalizeMeasures groups them into _scoreData.measures below.
  this._scoreData.subMeasuresById = {}
  // This walk visits every scoreDef and staffDef in document order, so it also enables
  // collapsing empty staves ("True to the Faith", 1985 Hymns) and collects the staff numbers
  const staffNumbers = [];
  const inForce = { timeSignature: [0, 0], keySignatureId: null, clefs: {} };
  const definitions = 'scoreDef, staffDef, keySig, meterSig, clef, measure';
  for (const element of this._scoreData.meiParsed.querySelectorAll(definitions)) {
    if (element.matches('scoreDef')) element.setAttribute('optimize', 'true');
    else if (element.matches('staffDef')) staffNumbers.push(Number.parseInt(element.getAttribute('n')));
    if (element.matches('measure')) {
      const subMeasureId = element.getAttribute('xml:id');
      this._scoreData.subMeasuresById[subMeasureId] = {
        subMeasureId: subMeasureId,
        measureIndex: null, // Added later
        subMeasureIndex: null, // Added later
        timeSignature: [...inForce.timeSignature],
        keySignatureId: inForce.keySignatureId, // As in keySignatureInfo; null where none is named
        clefs: inForce.clefs, // By staff number, as the clef's attributes
        // As drawn now: _updateMei keeps it in step with each rebuild. The measure's own, in
        // _scoreData.measures, stays the one the score writes.
        rightBarLine: element.getAttribute('right') ?? 'single',
        startQ: null, // Added later
        endQ: null, // Added later
        durationQ: null, // Added later
        firstChordPosition: null,
      }
    } else {
      this._applyMeiDefinition(element, inForce);
    }
  }
  this._scoreData.staffNumbers = staffNumbers;

  // The timemap is read before anything is annotated from it, so the sub-measure records come
  // out complete and the measures they make up are settled straight away -- in time for the
  // templates, which resolve `measure@beat` positions against them.
  if (!vrvTimemap || vrvTimemap.length === 0) {
    console.error('Error: Verovio returned an empty or invalid timemap. The score data may be malformed.');
    return;
  }
  const chordPositionIndex = this._indexChordPositions(vrvTimemap);
  this._scoreData.numChordPositions = chordPositionIndex.qstamps.length - 1;
  this._finalizeMeasures(elementsById, chordPositionIndex.qstamps);

  this._scoreData.trebleClefStaffNumbersSelector = Array.from(this._scoreData.meiParsed.querySelectorAll('clef[shape="G"]'))
    .map(cf => `[n="${Number.parseInt(cf.closest('staffDef, staff').getAttribute('n'))}"]`).join(',');
  this._scoreData.features.hasLyrics = this._scoreData.meiParsed.querySelector('verse') !== null;
  // Whether the score numbers its own verses. Settled here, before _updateMei can hand back a
  // pruned document, so the answer does not depend on which sections are being shown.
  this._scoreData.features.hasInlineVerseNumbers = this._scoreData.meiParsed.querySelector('verse label') !== null;
  this._normalizeParts(chordPositionIndex);

  // Normalize slurs by attaching them to chords when possible
  // This allows slurs to remain visible if notes are removed from the chord (such as when showing/hiding parts). This also makes the start and end points more precise (for example, in "The Morning Breaks" (1985 Hymns), without this change, the slur above "shadows" starts at the top of the note stem instead of close to the notehead).
  for (const slur of this._scoreData.meiParsed.querySelectorAll('slur')) {
    const measure = slur.parentElement;
    // A slur can be missing an end — one starting on a rest, for example — and a
    // slur attached by timestamp has neither
    const startId = slur.getAttribute('startid')?.substring(1);
    const endId = slur.getAttribute('endid')?.substring(1);
    // Resolved document-wide: a slur is a child of its start measure, so a slur spanning
    // measures has its endid in the next one. Example: "Amazing Grace" (Hymns for Home and
    // Church) ends two slurs on a chorded note in the following measure.
    const startElement = startId && elementsById.get(startId);
    const endElement = endId && elementsById.get(endId);
    if (startElement && startElement.parentElement.matches('chord')) {
      slur.setAttribute('startid', '#' + startElement.parentElement.getAttribute('xml:id'));
    }
    if (endElement && endElement.parentElement.matches('chord')) {
      slur.setAttribute('endid', '#' + endElement.parentElement.getAttribute('xml:id'));
    }
  }

  const chordPositionCounter = this._annotateFromTimemap(vrvTimemap, elementsById);

  /********** Annotate lyrics **********/

  // Add attributes to lyric elements: @ch-lyric-line-id, @ch-secondary
  // The same walk indexes the named elements by chord position and lyric line, so expansion
  // can look them up instead of running a document-wide selector for every chord position.
  // documentOrder is kept because a range naming several lyric lines wants them interleaved
  // as engraved, which is what one selector over both ids used to give.
  const lyricElementIndex = new Map();
  const documentOrder = new Map();
  const melodyLayers = this._melodyLayerByStaffAndChordPosition();
  this._normalizeLyricLineNumbers(melodyLayers);
  for (const lyricElement of this._scoreData.meiParsed.querySelectorAll('verse')) {
    // Skip empty syllables (usually these mark the end of a melisma's extender)
    if (lyricElement.textContent.trim() === '') continue;
    const staffNumber = lyricElement.closest('staff').getAttribute('n');
    // A lyric line is named by the row it's drawn on, so an id and @n always agree; which
    // verse a row is, with help text counted out, is _verseLineNumber's to say. Help text
    // is left unnamed: it's never sung, so nothing looks it up by line.
    const parentNoteOrChord = lyricElement.closest('[ch-chord-position]');
    if (!lyricElement.hasAttribute('ch-help-text')) {
      const lyricLineId = `${staffNumber}.${lyricElement.getAttribute('n')}`;
      lyricElement.setAttribute('ch-lyric-line-id', lyricLineId);
      const chordPosition = Number.parseInt(parentNoteOrChord.getAttribute('ch-chord-position'));
      if (!Number.isNaN(chordPosition)) {
        if (!lyricElementIndex.has(chordPosition)) lyricElementIndex.set(chordPosition, new Map());
        const byLine = lyricElementIndex.get(chordPosition);
        if (!byLine.has(lyricLineId)) byLine.set(lyricLineId, []);
        byLine.get(lyricLineId).push(lyricElement);
        documentOrder.set(lyricElement, documentOrder.size);
      }
    }
    // Mark secondary lyrics (examples: "It Is Well with My Soul"; "Were You There?")
    if (!this._singsMelodyWords(parentNoteOrChord, melodyLayers)) {
      lyricElement.setAttribute('ch-secondary', '');
    }
  }
  const lyricElementsAt = (chordPosition, lyricLineIds) => {
    const byLine = lyricElementIndex.get(chordPosition);
    if (!byLine) return [];
    const found = [];
    for (const lyricLineId of lyricLineIds) found.push(...(byLine.get(lyricLineId) ?? []));
    return found.length > 1 ? found.sort((a, b) => documentOrder.get(a) - documentOrder.get(b)) : found;
  };

  /********** Annotate directions and key **********/

  this._annotateDirections(elementsById, chordPositionIndex.qstamps);
  this._markInstructedLyricLines();

  this._scoreData.features.hasPickupMeasure = this._scoreData.measures[0]?.measureType === 'partial-pickup';
  // A part is named for the voice it carries, with a number when a voice is split ("alto-2")
  const partNames = this._scoreData.parts.map(part => part.partId.split('-')[0]);
  this._scoreData.features.hasDescant = partNames.includes('descant');
  this._scoreData.features.hasObbligato = partNames.includes('obbligato');
  // The melody as MIDI pitches, in the order it's printed
  this._scoreData.melodyPitches = this._scoreData.chordPositions
    .map(chordPositionInfo => chordPositionInfo.melodyNote?.pitch)
    .filter(pitch => Number.isInteger(pitch));
  this._normalizeSections(); // After parts and intro brackets are available
  this._normalizeChordSets(); // After <harm> elements have chord positions
  this._scoreData.harmStaffNumber = this._scoreData.meiParsed.querySelector('[ch-melody]')?.closest('staff')?.getAttribute('n') ?? '1';

  this._resolveKeySignatures();

  /********** Expand and finalize **********/

  this._buildExpandedChordPositions(chordPositionCounter, lyricElementsAt);
  // After the expansion walk, so each marker can say where it is played as well as where
  // it is printed
  this._markSectionChordPositions();

  // Check for various features
  const mei = this._scoreData.meiParsed;
  const features = this._scoreData.features;
  const has = (selector) => mei.querySelector(selector) !== null;
  features.hasIntroBrackets = has('[ch-intro-bracket]');
  features.hasChordSets = this._scoreData.chordSets.length > 0;
  features.hasFingeringMarks = has('fing');
  // Chord symbols engraved in the score, as opposed to chord sets supplied with it
  features.hasChordSymbols = has('harm');
  features.hasFermatas = has('fermata');
  features.hasTiedNotes = has('tie');
  // A line drawn after a syllable held over more notes (a melisma engraved as one, not just slurred)
  features.hasExtenderLine = has('syl[con="u"]');
  // The song plays more than it prints: repeats, jumps, verses sung over the same music, an introduction
  features.hasExpansion = this._scoreData.expandedChordPositions.length > this._scoreData.chordPositions.length;
  features.hasHelpText = has('[ch-help-text]');
  features.hasSecondaryLyrics = has('verse[ch-secondary]');
  features.hasTempoChange = mei.querySelectorAll('tempo').length > 1;
  features.hasTimeSignatureChange = new Set(this._scoreData.measures
    .filter(measure => measure.timeSignature[0]).map(measure => measure.timeSignature.join('/'))).size > 1;
  features.hasKeySignatureChange = this._scoreData.keySignatures.length > 1;
  // A part starts, stops or changes staves part-way through ("0:Unison; 92:SATB"); the melody
  // moving from one part to another ("0:SATB#T; 10:SATB") isn't a change of parts
  const refChordPositions = [...new Set(this._scoreData.parts.flatMap(part => Object.keys(part.chordPositionRefs).map(Number)))]
    .sort((a, b) => a - b);
  features.hasPartsChange = this._scoreData.parts.some(part => {
    const refs = Object.entries(part.chordPositionRefs);
    return Number(refs[0]?.[0]) !== refChordPositions[0]
      || new Set(refs.map(([, ref]) => JSON.stringify(ref.staffNumbers ?? []))).size > 1;
  });
  // The melody passes to another part while the part that had it goes on singing; a part that
  // stops ("0:Unison; 92:SATB") hands it on as a change of parts instead
  const refAt = (part, chordPosition) => Object.entries(part.chordPositionRefs)
    .filter(([position]) => Number(position) <= chordPosition).at(-1)?.[1];
  features.hasMelodyPartChange = refChordPositions.slice(1).some((chordPosition, index) =>
    this._scoreData.parts.some(part => refAt(part, refChordPositions[index])?.isMelody
      && !refAt(part, chordPosition)?.isMelody && refAt(part, chordPosition)?.staffNumbers?.length));
  features.hasVersesBelow = this._scoreData.sections.some(section => section.placement === 'below');
  // A staff's clefs, in its staffDef and part-way through the music, aren't all the same
  const clefsByStaff = this._groupBy([...mei.querySelectorAll('clef, staffDef')].filter(element => this._clefOf(element)),
    element => element.closest('staff, staffDef')?.getAttribute('n'));
  features.hasClefChange = [...clefsByStaff].some(([staffNumber, elements]) => staffNumber != null
    && new Set(elements.map(element => JSON.stringify(this._clefOf(element)))).size > 1);

  // Remove unneeded elements and attributes
  // Kept separate from the cleanup at the top of this function: these elements are read by
  // the passes above, so they can only go once everything has been annotated.
  for (const element of this._scoreData.meiParsed.querySelectorAll('staffGrp label, staffGrp labelAbbr, encodingDesc, workDesc, revisionDesc, pgHead, pgFoot, dir:has(lb)')) {
    element.remove();
  }
  const fileDesc = this._scoreData.meiParsed.querySelector('fileDesc');
  if (fileDesc) fileDesc.textContent = '';
  const staffNumbersWithLyrics = { above: new Set(), below: new Set() };
  for (const verse of this._scoreData.meiParsed.querySelectorAll('staff verse')) {
    const side = verse.getAttribute('place') === 'above' ? 'above' : 'below';
    staffNumbersWithLyrics[side].add(verse.closest('staff').getAttribute('n'));
  }
  // Remove through-measure bar lines where they conflict with lyrics (below a staff with lyrics below, or above a staff with lyrics above)
  for (const element of this._scoreData.meiParsed.querySelectorAll('staffGrp[bar\\.thru]')) {
    const staffNumbers = [...element.querySelectorAll('staffDef')].map(staffDef => staffDef.getAttribute('n'));
    if (staffNumbers.slice(0, -1).some(n => staffNumbersWithLyrics.below.has(n))
      || staffNumbers.slice(1).some(n => staffNumbersWithLyrics.above.has(n))) {
      element.removeAttribute('bar.thru');
    }
  }
  for (const element of this._scoreData.meiParsed.querySelectorAll('[dur\\.ppq]')) {
    element.removeAttribute('dur.ppq');
  }

  // Only read by the expansion pass above, and it holds a lyric element per named stanza,
  // which would otherwise be pinned for the life of the score
  this._scoreData.stanzaNamedLyricElements = null;

  // Save the complete MEI string
  this._scoreData.meiStringComplete = (new XMLSerializer()).serializeToString(this._scoreData.meiParsed);
  this._scoreData.meiParsedComplete = this._scoreData.meiParsed;
  this._updateMei();
}

// Add injectedSyllables to the MEI as if engraved: a verse printed below the music, or a fix
// replacing an engraved syllable (its label kept). Rows of chordPosition, text, connector and
// optional staffNumber, layerNumber, lineNumber, as objects or TSV with a header row. See the
// README's "Injected syllables", and _syllableConnectors for what each connector does.
ChScore.prototype._injectSyllables = function (vrvTimemap) {
  let rows = this._scoreData.injectedSyllables;
  if (typeof rows === 'string') {
    const lines = rows.split(/\r?\n/).filter(line => line.trim());
    const columns = lines.shift()?.split('\t').map(cell => cell.trim()) ?? [];
    if (lines.length && !columns.includes('chordPosition')) {
      console.warn('Ignoring injectedSyllables: a TSV string starts with a header row naming its columns, including chordPosition.');
      return;
    }
    rows = lines.map(line => {
      const cells = line.split('\t');
      return Object.fromEntries(columns.map((column, index) => [column, cells[index]]));
    });
  }
  if (!rows?.length) return;
  const meiParsed = this._scoreData.meiParsed;
  const number = (value) => (value == null || String(value).trim() === '') ? null : Number.parseInt(value);

  // The notes sounding at each chord position, numbered as _indexChordPositions numbers them
  const notesById = new Map([...meiParsed.querySelectorAll('note')].map(note => [note.getAttribute('xml:id'), note]));
  const notesByChordPosition = (vrvTimemap ?? [])
    .map(entry => (entry.on ?? []).concat(entry.restsOn ?? []))
    .filter(onIds => onIds.length > 0)
    .map(onIds => onIds.map(id => notesById.get(id)).filter(Boolean));
  const noteAt = (chordPosition, staffNumber, layerNumber) => notesByChordPosition[chordPosition]?.find(note =>
    this._staffNumberOf(note) === staffNumber && this._layerNumberOf(note) === layerNumber);

  // The lines each staff engraves. A row with no staff goes on the first staff with lyrics.
  const engravedLinesByStaff = new Map();
  for (const lyricElement of meiParsed.querySelectorAll('verse[n]')) {
    const staffNumber = this._staffNumberOf(lyricElement);
    if (!engravedLinesByStaff.has(staffNumber)) engravedLinesByStaff.set(staffNumber, new Set());
    engravedLinesByStaff.get(staffNumber).add(Number.parseInt(lyricElement.getAttribute('n')));
  }
  const firstStaffNumber = Math.min(...engravedLinesByStaff.keys());
  const defaultStaffNumber = Number.isFinite(firstStaffNumber) ? firstStaffNumber
    : Number.parseInt(meiParsed.querySelector('staffDef')?.getAttribute('n') ?? '1');
  rows = rows.map(row => {
    let connector = String(row.connector ?? '').trim().toUpperCase() || 'SPACE';
    if (!this._syllableConnectors[connector]) {
      console.warn(`Injected syllable "${row.text}" has an unknown connector "${connector}"; reading it as SPACE.`);
      connector = 'SPACE';
    }
    return {
      chordPosition: number(row.chordPosition),
      text: String(row.text ?? '').trim(),
      connector: this._syllableConnectors[connector],
      staffNumber: number(row.staffNumber) ?? defaultStaffNumber,
      layerNumber: number(row.layerNumber) ?? 1,
      lineNumber: number(row.lineNumber),
    };
  });

  // A row with no line goes on the staff's first unused one. Lines numbered past the engraved
  // ones follow straight on from them (and that default), in order, so line 10 can mean "after
  // the verses" without leaving 5-9 empty; a line within the engraved ones is kept.
  for (const staffNumber of new Set(rows.map(row => row.staffNumber))) {
    const staffRows = rows.filter(row => row.staffNumber === staffNumber);
    const engraved = engravedLinesByStaff.get(staffNumber) ?? new Set();
    const highest = Math.max(0, ...engraved);
    let defaultLine = 1;
    while (engraved.has(defaultLine)) defaultLine++;
    let next = highest + 1;
    if (staffRows.some(row => row.lineNumber == null) && defaultLine === next) next++;
    const renumbered = new Map([...new Set(staffRows.map(row => row.lineNumber).filter(line => line > highest))]
      .sort((a, b) => a - b).map((line, index) => [line, next + index]));
    for (const row of staffRows) row.lineNumber = row.lineNumber == null ? defaultLine : renumbered.get(row.lineNumber) ?? row.lineNumber;
  }

  // Each lyric line in sung order, so a syllable's place in its word can be read off its neighbours
  const rowsByLine = new Map();
  for (const row of rows) {
    if (row.chordPosition == null) continue;
    const key = `${row.staffNumber}.${row.layerNumber}.${row.lineNumber}`;
    if (!rowsByLine.has(key)) rowsByLine.set(key, []);
    rowsByLine.get(key).push(row);
  }
  for (const lineRows of rowsByLine.values()) {
    lineRows.sort((a, b) => a.chordPosition - b.chordPosition);
    const { staffNumber, layerNumber, lineNumber } = lineRows[0];
    // The line's element on a note, engraved or new: on the chord, or on a note inside it
    const lyricElementOn = (note) => {
      const target = note.closest('chord') ?? note;
      const engraved = [target, ...target.querySelectorAll('note')]
        .flatMap(element => [...element.children])
        .find(child => child.tagName === 'verse' && child.getAttribute('n') === String(lineNumber));
      if (engraved) return engraved;
      const lyricElement = this._createMeiElement(meiParsed, 'verse');
      lyricElement.setAttribute('n', lineNumber);
      target.appendChild(lyricElement);
      return lyricElement;
    };

    let previous = null; // The connector before this syllable
    for (const { chordPosition, text, connector } of lineRows) {
      const note = noteAt(chordPosition, staffNumber, layerNumber);
      if (!note) {
        console.warn(`Injected syllable "${text}" has no note to go on at chord position ${chordPosition}, staff ${staffNumber}, layer ${layerNumber}.`);
        continue;
      }
      if (text) {
        const lyricElement = lyricElementOn(note);
        for (const syl of lyricElement.querySelectorAll('syl')) syl.remove();
        // @wordpos: i(nitial), m(edial), t(erminal) or s(ingle), from the connectors either side
        const startsWord = previous?.endsWord ?? true;
        const wordpos = startsWord ? (connector.endsWord ? 's' : 'i') : (connector.endsWord ? 't' : 'm');
        const syl = this._createMeiElement(meiParsed, 'syl');
        syl.setAttribute('con', connector.con);
        syl.setAttribute('wordpos', wordpos);
        syl.setAttribute('ch-injected', '');
        for (const attribute of connector.attributes ?? []) syl.setAttribute(attribute, '');
        syl.textContent = text;
        lyricElement.appendChild(syl);
        previous = connector;
      }

      // The extender stops at the next note on this staff and layer
      if (connector.endsExtender) {
        let nextNote = null;
        for (let at = chordPosition + 1; !nextNote && at < notesByChordPosition.length; at++) {
          nextNote = noteAt(at, staffNumber, layerNumber);
        }
        // An empty syllable there ends the extender, which is how MEI marks where it stops
        const lyricElement = nextNote && lyricElementOn(nextNote);
        if (lyricElement && !lyricElement.querySelector('syl')) {
          const syl = this._createMeiElement(this._scoreData.meiParsed, 'syl');
          syl.setAttribute('con', 's');
          lyricElement.appendChild(syl);
        }
      }
    }
  }
}

// What follows an injected syllable: its MEI @con, whether it ends the word, and the attributes
// that carry what it adds to the lyrics text (read into the syllable records in _gatherSyllables)
ChScore.prototype._syllableConnectors = {
  NONE: { con: 's', endsWord: false }, // Nothing between syllables: languages written without spaces
  SPACE: { con: 's', endsWord: true },
  SPACE_TAB: { con: 's', endsWord: true, attributes: ['ch-wbr'] }, // A <wbr>, where a line may divide
  SPACE_NEWLINE: { con: 's', endsWord: true, attributes: ['ch-line-end'] },
  HYPHEN: { con: 'd', endsWord: false, attributes: ['ch-hyphen'] }, // A hyphen the word is spelled with
  HYPHEN_SOFT: { con: 'd', endsWord: false },
  EXTENDER: { con: 'u', endsWord: true },
  // The last syllable held by an extender, as MusicXML's extend@type="stop"
  EXTENDER_END: { con: 'u', endsWord: true, endsExtender: true },
  TIE_OVER: { con: 't', endsWord: true },
  TIE_UNDER: { con: 't', endsWord: true },
};

// Improve appearance of dir elements.
// Adds attributes to intro brackets: @ch-intro-bracket.
// Adds attributes to dir, harm, fermata, breath and caesura: @ch-chord-position.
ChScore.prototype._annotateDirections = function (elementsById, chordPositionQstamps) {
  let currentSubMeasureId = null;
  this._scoreData.features.hasOstinato = (this._scoreData.scoreMetadata.textBlocks ?? [])
    .some(block => this._patterns.ostinato.test(block.text));

  for (const element of this._scoreData.meiParsed.querySelectorAll('measure, dir, harm, fermata, breath, caesura')) {
    if (element.matches('measure')) {
      currentSubMeasureId = element.getAttribute('xml:id');
    } else {
      let qstamp;
      let chordPosition;
      const tstamp = Number.parseFloat(element.getAttribute('tstamp'));
      const startid = element.getAttribute('startid')?.substring(1);
      const subMeasureInfo = this._scoreData.subMeasuresById[currentSubMeasureId];
      if (tstamp) {
        qstamp = this._tstampToQstamp(tstamp, subMeasureInfo.startQ, subMeasureInfo.endQ, subMeasureInfo.timeSignature[1]);
        chordPosition = this._bisectLeft(chordPositionQstamps, qstamp);
      } else if (startid) {
        const refNote = elementsById.get(startid);
        chordPosition = Number.parseInt(refNote?.getAttribute('ch-chord-position'));
        if (Number.isNaN(chordPosition)) {
          // Handle fermatas placed on a space or barline
          qstamp = this._qstampOfUnnumbered(refNote);
          chordPosition = qstamp == null ? null : this._bisectLeft(chordPositionQstamps, qstamp);
        } else {
          qstamp = this._scoreData.chordPositions[chordPosition].startQ;
        }
      }

      // Set chord position
      if (chordPosition != null) element.setAttribute('ch-chord-position', chordPosition);

      // Drawn in the space after the note it is attached to, so the bisect above lands on the
      // note after the mark -- the chord position the next phrase starts at, which is what
      // reads it. Neither carries text or takes layout, so the rest of this loop is moot.
      if (element.matches('breath, caesura')) continue;

      // Clean up formatted text
      for (const rend of element.querySelectorAll('rend')) {
        const rendText = rend.textContent.trim();
        rend.removeAttribute('fontfam');
        if (rendText === '𝄌') { // Improve appearance of coda symbol
          rend.setAttribute('fontstyle', 'normal');
          rend.setAttribute('glyph.auth', 'smufl');
        }
      }

      // Mark intro brackets and round markers
      const elementText = element.textContent.trim();
      if (elementText === '⌜') {
        element.setAttribute('ch-intro-bracket', 'start');
      } else if (elementText === '⌝') {
        element.setAttribute('ch-intro-bracket', 'end');
      } else if (this._patterns.roundMarker.test(elementText)) {
        element.setAttribute('ch-round-marker', '');
        this._scoreData.features.hasRound = true;
      }
      if (this._patterns.ostinato.test(elementText)) this._scoreData.features.hasOstinato = true;

      // If qstamp is at the end of the measure, right-align it to prevent it from sticking out too far
      // See https://github.com/rism-digital/verovio/issues/4239
      if (qstamp === subMeasureInfo.endQ) {
        const halignRend = this._createMeiElement(this._scoreData.meiParsed, 'rend');
        halignRend.setAttribute('halign', 'right');
        while (element.firstChild) halignRend.appendChild(element.firstChild);
        element.appendChild(halignRend);
      }

    }
  }
}

// Get key signature info, and the nearby keys a score can be transposed into.
// On scores converted from MXL, use <keySig> attributes (sig, pname, accid, mode).
// On scores converted from ABC, use <scoreDef> attributes (key.sig, key.pname, key.accid, key.mode).
ChScore.prototype._resolveKeySignatures = function () {
  const keySignatureElement = this._scoreData.meiParsed.querySelector('keySig');
  const scoreDefElement = this._scoreData.meiParsed.querySelector('scoreDef');
  const tonality = keySignatureElement?.getAttribute('mode') ?? scoreDefElement?.getAttribute('key.mode') ?? 'major';
  const keySignatures = this._getKeySignatures(tonality);
  // The key the score opens in: its first keySig, or the scoreDef's own attributes
  const keyElement = keySignatureElement ?? scoreDefElement;
  const defaultKeySignatureId = keyElement ? this._keySignatureIdOf(keyElement, tonality) : null;
  const defaultKeySignatureInfo = keySignatures?.[defaultKeySignatureId] ?? null;
  if (!defaultKeySignatureId) {
    const sig = keyElement?.getAttribute('sig') ?? keyElement?.getAttribute('key.sig');
    console.error(`Error: Unrecognized key signature (sig: ${sig}, mode: ${tonality}).`);
  }
  this._scoreData.keySignatures = this._getKeySignatureIds(tonality);

  // Get nearby key signatures
  const nearbyKeySignatureIds = defaultKeySignatureId ? Object.keys(keySignatures) : [];
  const midpointIndex = (nearbyKeySignatureIds.length - 1) / 2;
  const keyIndex = nearbyKeySignatureIds.indexOf(defaultKeySignatureId);
  if (keyIndex < midpointIndex) {
    const itemsToMove = nearbyKeySignatureIds.splice(keyIndex - midpointIndex);
    nearbyKeySignatureIds.unshift(...itemsToMove);
  } else if (keyIndex > midpointIndex) {
    const itemsToMove = nearbyKeySignatureIds.splice(0, keyIndex - midpointIndex);
    nearbyKeySignatureIds.push(...itemsToMove);
  }
  const nearbyKeySignatures = [];
  for (let nk = 0; nk < nearbyKeySignatureIds.length; nk++) {
    const keySignatureId = nearbyKeySignatureIds[nk];
    const keySignatureInfo = keySignatures[keySignatureId];
    let midiPitchOffset = keySignatureInfo.midiPitch - defaultKeySignatureInfo.midiPitch;
    if (nk > 7 && midiPitchOffset < 0) {
      midiPitchOffset += 12;
    } else if (nk < 7 && midiPitchOffset > 0) {
      midiPitchOffset -= 12;
    }
    nearbyKeySignatures.push({
      keySignatureId: keySignatureId,
      midiPitchOffset: midiPitchOffset,
      ...keySignatureInfo,
    });
  }
  this._scoreData.keySignatureInfo = defaultKeySignatureId ? {
    keySignatureId: defaultKeySignatureId,
    nearbyKeySignatures: nearbyKeySignatures,
    ...defaultKeySignatureInfo,
  } : null;
}

// Get expanded chord positions (expand verses, repeats, codas, etc. based on score map).
// An instruction printed in the gap between the staves, saying what a lyric line is for:
// "(*Optional)" in "My Covenants", "(4th verse)" in "Dear to the Heart of the Shepherd".
// Matched by shape rather than wording, so it reads the same in any language: a parenthetical
// or a phrase ending in a colon, carrying a footnote mark or a number.
const CH_LYRIC_INSTRUCTION = /^\(.*\)$|:$/;
const CH_FOOTNOTE_MARK = /[*\u2020\u2021]/;

// A line marked with a footnote mark is an alternate text for an occasion ("*Alternate text
// for baptism day."), not a verse sung in sequence. Its words are read out beside that
// footnote and the line and instruction then come out of the score.
// The pass an instruction names: a digit where it writes one, else a spelled-out number,
// which is the one thing here that has to be read in the score's own language.
ChScore.prototype._instructedPassNumber = function (text) {
  const digits = this._markerNumber(text);
  if (digits != null) return digits;
  const numberWords = this._ordinalWords[this._scoreData.scoreMetadata?.lang] ?? [];
  // Whole words, and the longest form found: "décimo primero" is 11, not the 1 inside it
  const spelled = ` ${text.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean).join(' ')} `;
  let found = null;
  numberWords.forEach((forms, index) => {
    for (const form of forms) {
      if (spelled.includes(` ${form} `) && form.length > (found?.form.length ?? 0)) {
        found = { form, number: index + 1 };
      }
    }
  });
  return found?.number ?? null;
}

ChScore.prototype._markInstructedLyricLines = function () {
  const meiParsed = this._scoreData.meiParsed;
  const melodyStaff = this._staffNumberOf(meiParsed.querySelector('[ch-melody]'));
  // The verse each instruction names, to be turned into the section it belongs to once
  // sections are derived (_buildExpandedChordPositions).
  this._scoreData.instructedVerseByDir = new Map();
  if (Number.isNaN(melodyStaff)) return;

  const chordPositionOf = (verse) =>
    Number.parseInt(verse.closest('note, chord')?.getAttribute('ch-chord-position'));
  const staffVerses = [...meiParsed.querySelectorAll(`staff[n="${melodyStaff}"] verse`)];
  const sungVerses = staffVerses.filter(verse => verse.querySelector('syl:not(:empty)'));
  const textBlocks = this._scoreData.scoreMetadata?.textBlocks ?? [];

  // An instruction over a staff above the melody's can say which verse that optional descant
  // or obbligato joins in on ("Optional descant (with verse 3)"). It sings from there on, so
  // the staff and any line it carries belong to that verse and the ones after it.
  const directionsAbove = [...meiParsed.querySelectorAll('dir[place="above"][staff]')];
  this._scoreData.staffEntersAtVerse = new Map();
  for (const dir of directionsAbove) {
    const staff = Number.parseInt(dir.getAttribute('staff'));
    if (staff >= melodyStaff) continue;
    const entersAt = this._instructedPassNumber(dir.textContent.trim().replace(/\s+/g, ' '));
    if (!(entersAt > 1)) continue;
    this._scoreData.staffEntersAtVerse.set(staff, entersAt);
    this._scoreData.instructedVerseByDir.set(dir, entersAt);
  }

  // Under the melody's lyrics: over a staff below it, or under the melody staff itself (as
  // resource-parser places words between a hymn's staves)
  const directionsUnder = [...directionsAbove.filter(dir => Number.parseInt(dir.getAttribute('staff')) > melodyStaff),
    ...meiParsed.querySelectorAll(`dir[place="below"][staff="${melodyStaff}"]`)];
  for (const dir of directionsUnder) {
    const text = dir.textContent.trim().replace(/\s+/g, ' ');
    if (!CH_LYRIC_INSTRUCTION.test(text)) continue;
    // A mark points at a footnote, making the line an alternate text; a number names the pass
    // it is sung on ("(4th verse)"). Anything else is not an instruction about a lyric line.
    const mark = CH_FOOTNOTE_MARK.exec(text)?.[0];
    const footnoteIndex = mark
      ? textBlocks.findIndex(block => block.text.trimStart().startsWith(mark)) : -1;
    const pass = mark ? 0 : this._instructedPassNumber(text);
    if (footnoteIndex === -1 && !(pass > 0)) continue;
    const from = Number.parseInt(dir.getAttribute('ch-chord-position'));
    if (Number.isNaN(from)) continue;

    // The extra line where the instruction is printed: the lowest line the melody staff is
    // still singing there, the verses above it being the ones sung in sequence
    const at = sungVerses.filter(verse => chordPositionOf(verse) >= from);
    const lineNumber = Math.max(...at.map(verse => Number.parseInt(verse.getAttribute('n'))));
    if (!Number.isFinite(lineNumber)) continue;

    const instructed = at.filter(verse => Number.parseInt(verse.getAttribute('n')) === lineNumber);
    // A line sung on one named pass stays in the lyrics, on that pass alone
    if (pass) {
      for (const verse of instructed) verse.setAttribute('ch-pass', pass);
      this._scoreData.instructedVerseByDir.set(dir, pass);
      // Over a passage stacking fewer lines than the verses before it, the passage is a chorus and
      // the line one pass's alternate ("Chorus after fourth verse:" in "O Thou Rock of Our Salvation")
      const versesBefore = new Set(sungVerses.filter(verse => chordPositionOf(verse) < from).map(verse => verse.getAttribute('n')));
      const until = Math.max(...instructed.map(chordPositionOf));
      if (versesBefore.size > lineNumber) {
        for (const verse of at) {
          if (chordPositionOf(verse) <= until && !verse.getAttribute('label')) verse.setAttribute('label', 'chorus');
        }
      }
      continue;
    }
    const words = [];
    for (const verse of instructed) {
      for (const syl of verse.querySelectorAll('syl:not(:empty)')) {
        const continues = !this._startsWord(syl);
        if (continues && words.length) words[words.length - 1] += syl.textContent.trim();
        else words.push(syl.textContent.trim());
      }
    }
    // Onto the footnote it belongs to, as another line of the same block -- the way a score
    // that prints its alternate words rather than engraving them reads ("*Alternate phrases:"
    // in "If You're Happy")
    if (words.length) {
      const footnote = textBlocks[footnoteIndex];
      footnote.text += `\n${words.join(' ')}`;
      footnote.html += `\n${words.join(' ')}`;
    }
    // The words are read out, so the line and its instruction come out of the score and
    // nothing downstream has to skip them. The line goes whole: a verse holding only an empty
    // syllable is a melisma's closing stub, which sings nothing but still draws a lyric row.
    for (const verse of staffVerses) {
      if (Number.parseInt(verse.getAttribute('n')) === lineNumber
        && chordPositionOf(verse) >= from) verse.remove();
    }
    dir.remove();
  }
}

// Adds attributes to lyric elements: @ch-section-id, @ch-chorus.
ChScore.prototype._buildExpandedChordPositions = function (chordPositionCounter, lyricElementsAt) {
  this._scoreData.expandedChordPositions = [];
  this._scoreData.audibleExpandedChordPositions = [];
  let expandedChordPositionQStartCounter = 0;
  // A range left without an end runs to the end of the score; settle that before walking.
  for (const sectionInfo of this._scoreData.sections) {
    for (const chordPositionRange of sectionInfo.chordPositionRanges) {
      if (!chordPositionRange.end) chordPositionRange.end = chordPositionCounter;
    }
  }
  // A pickup labelled for a later verse ("(3.)" in "A Child's Prayer") is sung at the end of
  // the verse before it, so it sounds there on its own staff, whichever staves that verse uses.
  const pickupsAt = new Map(); // chord position -> [{ staffNumber, verseNumber }]
  const verseSections = this._scoreData.sections.filter(section => section.type === 'verse');
  for (const [lyricElement, verseNumber] of this._pickupVerses(this._scoreData.meiParsed.querySelectorAll('verse[ch-lyric-line-id]'))) {
    const chordPosition = Number.parseInt(lyricElement.closest('[ch-chord-position]')?.getAttribute('ch-chord-position'));
    if (Number.isNaN(chordPosition)) continue;
    if (!pickupsAt.has(chordPosition)) pickupsAt.set(chordPosition, []);
    pickupsAt.get(chordPosition).push({ staffNumber: this._staffNumberOf(lyricElement), verseNumber });
  }
  // An instruction naming a verse belongs to the passage it is *printed in*, on the pass it
  // names: "(4th verse)" is printed in the chorus, so it belongs to the fourth chorus rather
  // than to verse 4. Keyed by chord position, to be named in the walk below.
  const instructionsAt = this._groupBy([...this._scoreData.instructedVerseByDir ?? []],
    ([dir]) => Number.parseInt(dir.getAttribute('ch-chord-position')));
  // For each chord position, whether each pass that sings it has a melody syllable there
  const melodySyllableByPass = new Map();
  // A melisma: a syllable still being sung when the melody moves on to another note. Followed
  // pass by pass, where the section changes.
  let heldSectionId = null;
  let syllableHeld = false;
  let hasMelisma = false;

  // Records the numbering `ch-expanded-chord-position` indexes into; expansion replays
  // this sequence rather than deriving it again.
  for (const { range, chordPosition, expandedChordPosition: expandedChordPositionCounter, passNumber }
    of this._walkSungChordPositions(this._sectionChordPositionRanges())) {
    const sectionInfo = range.sectionInfo;
    let staffNumbers = range.staffNumbers ?? this._scoreData.staffNumbers;
    // A verse's number is its marker, or its place among the verses where it has none
    const verseNumber = this._markerNumber(sectionInfo.marker)
      ?? (sectionInfo.type === 'verse' ? verseSections.indexOf(sectionInfo) + 1 : NaN);
    const pickupStaves = (pickupsAt.get(chordPosition) ?? [])
      .filter(pickup => pickup.verseNumber === verseNumber + 1).map(pickup => pickup.staffNumber);
    if (pickupStaves.length > 0) staffNumbers = [...new Set([...staffNumbers, ...pickupStaves])].sort((a, b) => a - b);

    // Add attribute: dir@ch-section-id
    for (const [dir, verse] of instructionsAt.get(chordPosition) ?? []) {
      if (verse === passNumber) this._addSectionId(dir, sectionInfo.sectionId);
    }

    const lyricLabels = [];
    const lyricSyllables = [];
    if (range.lyricLineIds) {
      const lyricElements = lyricElementsAt(chordPosition, range.lyricLineIds);
      const melodySyllables = [];
      for (const lyricElement of lyricElements) {
        // Add attribute: verse@ch-section-id, for lyric elements no stanza named -- a tail word
        // dropped as a duplicate, or the parenthesized copy of a pickup. Those are still
        // drawn, so they keep the section their music sits in.
        if (!this._scoreData.stanzaNamedLyricElements?.has(lyricElement)) {
          this._addSectionId(lyricElement, sectionInfo.sectionId);
        }

        // Add attribute: verse@ch-chorus
        if (sectionInfo.type === 'chorus' || lyricElement.getAttribute('label') === 'chorus') {
          lyricElement.setAttribute('ch-chorus', '');
          lyricElement.removeAttribute('label');
        }

        for (const label of lyricElement.querySelectorAll('label')) {
          const text = label.textContent.trim();
          if (text) lyricLabels.push(text);
        }
        for (const syl of lyricElement.querySelectorAll('syl:not(:empty)')) {
          const text = syl.textContent.trim();
          if (!text) continue;
          lyricSyllables.push(text);
          if (!lyricElement.hasAttribute('ch-secondary')) melodySyllables.push(text);
        }
      }

      // Only passes that sing: an introduction drawn from the verse names no lines
      if (range.lyricLineIds.length) {
        // A dash is printed where a verse skips the note, so it isn't a syllable
        const hasMelodySyllable = melodySyllables.some(text => !this._patterns.holdDash.test(text));
        if (!melodySyllableByPass.has(chordPosition)) melodySyllableByPass.set(chordPosition, []);
        melodySyllableByPass.get(chordPosition).push(hasMelodySyllable);

        // A rest or a dash ends the syllable; a note tied over carries it without a new note
        const melodyNote = this._scoreData.chordPositions[chordPosition].melodyNote;
        if (sectionInfo.sectionId !== heldSectionId) syllableHeld = false;
        heldSectionId = sectionInfo.sectionId;
        if (!melodyNote || melodyNote.isRest || (melodySyllables.length && !hasMelodySyllable)) {
          syllableHeld = false;
        } else if (!melodyNote.isTiedNote) {
          if (hasMelodySyllable) syllableHeld = true;
          else if (syllableHeld) hasMelisma = true;
        }
      }
    }

    // Get expanded chord position info
    const expandedChordPositionInfo = {
      chordPositionInfo: this._scoreData.chordPositions[chordPosition],
      startQ: expandedChordPositionQStartCounter,
      endQ: expandedChordPositionQStartCounter + this._scoreData.chordPositions[chordPosition].durationQ,
      sectionId: sectionInfo.sectionId,
      // Passes over this chord position so far; lets expansion replay the sequence.
      passNumber: passNumber,
      staffNumbers: staffNumbers,
      lyricLabels: lyricLabels,
      lyricSyllables: lyricSyllables,
      lyricIsSkipSymbol: ['—'].includes(lyricSyllables.join()),
      midiNotes: [], // Added later
      midiStartTime: null, // Added later
      midiEndTime: null, // Added later
    }
    this._scoreData.expandedChordPositions.push(expandedChordPositionInfo);
    if (this._scoreData.chordPositions[chordPosition].isAudible) {
      this._scoreData.audibleExpandedChordPositions.push(expandedChordPositionCounter);
    }

    // Add expanded chord position info to chord position info
    if (!this._scoreData.chordPositions[chordPosition].expandedChordPositions[sectionInfo.sectionId]) {
      this._scoreData.chordPositions[chordPosition].expandedChordPositions[sectionInfo.sectionId] = [];
    }
    this._scoreData.chordPositions[chordPosition].expandedChordPositions[sectionInfo.sectionId].push(expandedChordPositionCounter);

    // Add expanded chord positions to section info
    if (sectionInfo.expandedChordPositionStart == null) {
      sectionInfo.expandedChordPositionStart = expandedChordPositionCounter;
    }
    sectionInfo.expandedChordPositionEnd = expandedChordPositionCounter;

    expandedChordPositionQStartCounter += this._scoreData.chordPositions[chordPosition].durationQ;
  }
  // A note some verses sing a syllable on and others don't: skipped with a dash, held over from
  // the syllable before, or left without one
  this._scoreData.features.hasSkippedSyllables = [...melodySyllableByPass.values()]
    .some(passes => passes.includes(true) && passes.includes(false));
  this._scoreData.features.hasMelisma = hasMelisma;
}

// Get chord position, note, rest, and measure info from Verovio timemap.
// Adds attributes to chords, notes, and rests: @ch-chord-position, @ch-part-id, @ch-melody.
// Verovio timemap should include regular notes, tied notes, cue notes, and rests (may also
// include grace notes -- need to test). Returns the number of chord positions written.
ChScore.prototype._annotateFromTimemap = function (vrvTimemap, elementsById) {
  this._scoreData.chordPositions = []
  this._scoreData.audibleChordPositions = [];
  const staffPartIdsCache = new Map();
  // Which note a tied continuation carries on from; the records hold the tie the other way
  const tiedFrom = new Map();
  for (const elementId in this._scoreData.notesAndRestsById) {
    const tiedNoteId = this._scoreData.notesAndRestsById[elementId].tiedNoteId;
    if (tiedNoteId) tiedFrom.set(tiedNoteId, elementId);
  }
  // Durations up front, from the on/off pairs in the timemap. The sort below needs them
  // while a chord position is being built, which is before the note's own off entry is
  // reached and elementInfo.durationQ is filled in.
  const durationQById = new Map();
  const onQById = new Map();
  for (const entry of vrvTimemap) {
    for (const elementId of (entry.on ?? []).concat(entry.restsOn ?? [])) {
      onQById.set(elementId, entry.qstamp);
    }
    for (const elementId of (entry.off ?? []).concat(entry.restsOff ?? [])) {
      if (onQById.has(elementId)) durationQById.set(elementId, entry.qstamp - onQById.get(elementId));
    }
  }
  const totalDurationQ = (note) => (durationQById.get(note.elementId) ?? 0)
    + (note.tiedNoteId ? durationQById.get(note.tiedNoteId) ?? 0 : 0);
  let chordPositionCounter = 0;
  let previousSectionElement;
  let measureIndex;
  let previousChordPositionInfo;
  for (const entry of vrvTimemap) {
    const onIds = (entry.on ?? []).concat(entry.restsOn ?? []);
    const offIds = (entry.off ?? []).concat(entry.restsOff ?? []);
    if (entry.measureOn) {
      // Only the measure is wanted here: the sub-measure spans were filled from this same
      // timemap before this walk
      previousSectionElement = elementsById.get(entry.measureOn).closest('section, ending');
      if (!previousSectionElement.hasAttribute('ch-chord-position')) previousSectionElement.setAttribute('ch-chord-position', '')
      measureIndex = this._scoreData.subMeasuresById[entry.measureOn].measureIndex;
    }
    if (onIds.length > 0) {
      const notesAndRests = [];
      let chordPositionIsAudible = false;
      previousSectionElement.setAttribute('ch-chord-position', previousSectionElement.getAttribute('ch-chord-position') + ` ${chordPositionCounter}`);
      for (const elementId of onIds) {
        const elementInfo = this._scoreData.notesAndRestsById[elementId];
        if (!elementInfo) continue;
        elementInfo.chordPosition = chordPositionCounter;
        elementInfo.startQ = entry.qstamp;
        elementInfo.meiElement.setAttribute('ch-chord-position', elementInfo.chordPosition);
        if (elementInfo.meiChordElement) {
          elementInfo.meiChordElement.setAttribute('ch-chord-position', elementInfo.chordPosition);
        }
        if (elementInfo.isAudible) chordPositionIsAudible = true;
        notesAndRests.push(elementInfo);
      }

      // Sort notes to make aligning with MIDI notes easier: by pitch, then by how long the
      // note sounds, counting the note it ties into
      notesAndRests.sort((a, b) => a.pitch - b.pitch || totalDurationQ(a) - totalDurationQ(b));

      // Assign notes to parts
      // Order of notes is reversed to align with parts, which are sorted highest to lowest
      if (notesAndRests.length > 0) this._scoreData.features.hasPartInfo = true;
      let melodyNote = null;
      const numNotesByChord = {};
      const chordSizes = {};

      // What the engraver drew on each staff here, which is what says whether the staff is
      // carrying more lines than it has parts, and how its layers are stemmed
      const pitched = notesAndRests.filter(note => !note.isRest);
      const notesByStaff = this._groupBy(pitched, note => note.staffNumber);
      const stemByNote = new Map(pitched.map(note => [note,
        note.meiElement.getAttribute('stem.dir')
        ?? note.meiChordElement?.getAttribute('stem.dir')
        ?? (note.layerNumber % 2 !== 0 ? 'up' : 'down')]));

      // The parts on a staff only change where the parts do, so they are read once per staff
      // here rather than once per note. `padding` is what a note none of them can take is
      // called: the score's own whole-score part, or the name _buildPartsFromTemplate pads with.
      const partsByStaff = new Map();
      const staffPartsOf = (staffNumber) => {
        if (!partsByStaff.has(staffNumber)) {
          const [staffPartIds, melodyPartIds, fullPartIds] = this._staffPartIds(
            staffNumber, chordPositionCounter, this._scoreData.parts, staffPartIdsCache);
          partsByStaff.set(staffNumber, { staffPartIds, melodyPartIds,
            padding: fullPartIds.length ? fullPartIds
              : [this._scoreData.features.hasLyrics ? 'accompaniment' : 'instrumental'] });
        }
        return partsByStaff.get(staffNumber);
      };

      // A staff sounding more notes than it has parts is carrying one that is none of them:
      // a cue-size note the accompaniment plays and nobody sings, like the Ab2 under the bass
      // in "The Star-Spangled Banner". Cue size also marks a note that is sung but optional,
      // so the words under it are what tell the two apart.
      const setAside = new Set();
      const setAsidePerChord = {};
      const deepStaffIndex = new Map();
      const sungLayersByStaff = new Map();
      const tiedHold = new Map();
      const reservedByStaff = new Map();
      const isUnsungCue = (note) => note.isCue && !chChild(note.meiElement, 'verse');
      const countOutOfChord = (note) => {
        const chordId = note.meiChordElement?.getAttribute('xml:id');
        if (chordId) setAsidePerChord[chordId] = (setAsidePerChord[chordId] ?? 0) + 1;
      };
      const setAsideNote = (note) => { setAside.add(note); countOutOfChord(note); };
      // A staff part index counts from the end when negative; this is the place it names
      const slotOf = (index, length) => index < 0 ? length + index : index;

      // A cue note chorded with a sung one is an alternative for that part rather than a line
      // of its own: the small C5 over "chil-dren" in "How Dear to God Are Little Children" is
      // a higher note for whoever can reach it. It takes the part of the note it is written
      // against, and is counted out of the chord so it can't push that note down a place.
      const optionalCue = new Map();
      for (const note of pitched) {
        if (!note.isCue || !note.meiChordElement) continue;
        const mates = (notesByStaff.get(note.staffNumber) ?? []).filter(other =>
          other !== note && other.meiChordElement === note.meiChordElement && !other.isCue);
        if (!mates.length) continue;
        optionalCue.set(note, mates.reduce((nearest, other) =>
          Math.abs(other.pitch - note.pitch) < Math.abs(nearest.pitch - note.pitch) ? other : nearest));
        countOutOfChord(note);
      }
      for (const [staffNumber, staffNotes] of notesByStaff) {
        const { staffPartIds: partIds } = staffPartsOf(staffNumber);
        const sung = staffNotes.filter(note => !note.isCue).map(note => note.pitch);

        // A voice of nothing but wordless cue notes is an accompaniment line sharing the
        // singers' staff, however much room the staff's parts have left -- the small chords
        // under the sopranos in "God of Our Fathers, Whose Almighty Hand". All of it goes,
        // not just what the staff has no room for.
        if (sung.length) {
          for (const layer of this._groupBy(staffNotes, note => note.layerNumber).values()) {
            if (layer.every(isUnsungCue)) for (const note of layer) setAsideNote(note);
          }
        }

        // Then however many spare places are left, outermost cue note first and lowest after,
        // since an extra note is usually written under the voicing
        const spare = staffNotes.filter(note =>
          !optionalCue.has(note) && !setAside.has(note)).length - partIds.length;
        if (spare > 0) {
          const lowest = Math.min(...sung, Infinity);
          const highest = Math.max(...sung, -Infinity);
          const outside = (note) => sung.length
            ? Math.max(lowest - note.pitch, note.pitch - highest, 0) : 0;
          staffNotes.filter(note => isUnsungCue(note) && !setAside.has(note))
            .sort((a, b) => (outside(b) - outside(a)) || (a.pitch - b.pitch))
            .slice(0, spare).forEach(setAsideNote);
        }

        // A note tied from an earlier position is the same note still sounding, so it keeps the
        // part it already had and holds that place against the others. The melody held across
        // the last bar of "I'll Walk with You" is voice 3, and the fresh voice 1 note above it
        // is the accompaniment rather than a second melody.
        for (const note of staffNotes) {
          if (!note.isTiedNote) continue;
          const origin = this._scoreData.notesAndRestsById[tiedFrom.get(note.elementId)];
          if (!origin || origin.staffPartIndex === null) continue;
          tiedHold.set(note, origin);
          if (!reservedByStaff.has(staffNumber)) reservedByStaff.set(staffNumber, new Set());
          reservedByStaff.get(staffNumber).add(slotOf(origin.staffPartIndex, partIds.length));
        }

        // Which of the staff's layers hold a note that is actually sung, by stem direction.
        // A cue note doesn't: the one over the final chord of "Rise Up, O Men of God" (Men's
        // Choir) is optional, so the chord under it is free to be both tenors.
        const sounding = staffNotes.filter(note => !setAside.has(note) && !optionalCue.has(note));
        const sungLayers = { up: new Set(), down: new Set() };
        for (const note of sounding) {
          if (note.isCue) continue;
          sungLayers[stemByNote.get(note) === 'up' ? 'up' : 'down'].add(note.layerNumber);
        }
        sungLayersByStaff.set(staffNumber, sungLayers);

        // Two layers can say which is which by stem direction alone, but a third has no
        // direction left, and layer numbers need not run top down -- "What God Calls Us To"
        // writes its bass in voice 1, stems down. So past two layers the notes are ranked
        // within their direction: stems up from the top part, stems down from the bottom.
        if (new Set(sounding.map(note => note.layerNumber)).size <= 2) continue;
        const up = sounding.filter(note => stemByNote.get(note) === 'up').sort((a, b) => b.pitch - a.pitch);
        const down = sounding.filter(note => stemByNote.get(note) !== 'up').sort((a, b) => a.pitch - b.pitch);
        up.forEach((note, index) => deepStaffIndex.set(note, index));
        down.forEach((note, index) =>
          deepStaffIndex.set(note, Math.max(partIds.length - 1 - index, up.length)));
      }
      // Everything a settled note carries, so the four ways of settling one can't drift apart
      const assignPart = (note, partIds, staffPartIndex = null) => {
        note.partIds = partIds;
        note.staffPartIndex = staffPartIndex;
        note.meiElement.setAttribute('ch-part-id', partIds.join(' '));
      };
      for (const note of notesAndRests.slice().reverse()) {
        if (optionalCue.has(note)) continue; // Takes its mate's part, once that is settled
        const layerNumber = note.layerNumber;
        const staffNumber = note.staffNumber;

        if (tiedHold.has(note)) {
          const origin = tiedHold.get(note);
          assignPart(note, [...origin.partIds], origin.staffPartIndex);
          note.isMelody = origin.isMelody;
          if (note.isMelody) {
            note.meiElement.setAttribute('ch-melody', '');
            this._scoreData.features.hasMelodyInfo = true;
            if (!melodyNote) melodyNote = note;
          }
          continue;
        }

        const { staffPartIds, melodyPartIds, padding } = staffPartsOf(staffNumber);
        if (setAside.has(note)) {
          // Counted out of the chord below too, so it can't shift the parts the others get
          assignPart(note, [...padding]);
          note.isMelody = false;
          continue;
        }

        let positionInChord = null;
        const chordId = note.meiChordElement?.getAttribute('xml:id');
        if (chordId) {
          if (!(chordId in numNotesByChord)) {
            numNotesByChord[chordId] = 0;
            chordSizes[chordId] = note.meiChordElement.querySelectorAll('note').length
              - (setAsidePerChord[chordId] ?? 0);
          }
          positionInChord = numNotesByChord[chordId];
          numNotesByChord[chordId] += 1;
        }

        // Calculate staff part index
        let staffPartIndex;
        if (deepStaffIndex.has(note)) {
          // Ranked by stem direction above, because the staff carries more than two layers
          staffPartIndex = deepStaffIndex.get(note);
        } else if (layerNumber % 2 !== 0) {
          // Odd layer (stems up) – staff part index should be positive
          staffPartIndex = positionInChord || 0;
        } else {
          // Even layer (stems down) – staff part index should be negative
          staffPartIndex = chordId ? positionInChord - chordSizes[chordId] : -1;
        }

        // A chord fills the parts from its own end -- stems up from the top, stems down from
        // the bottom -- reaching the far end only where no other layer's sung note holds it.
        // Past that it doubles back onto the last part it can reach, the one singing it:
        // "Reverently and Meekly Now" writes the soprano over a G4+Bb4, which is the alto
        // divided. Anything else past the last part takes the padding name.
        let within = staffPartIds.length > Math.abs(staffPartIndex);
        if (chordId) {
          // A staff whose own notes are all rests here has no layer holding either end
          const far = sungLayersByStaff.get(staffNumber)?.[stemByNote.get(note) === 'up' ? 'down' : 'up'];
          const farHeld = !!far && (far.size > 1 || (far.size === 1 && !far.has(layerNumber)));
          const room = (farHeld ? staffPartIds.length - 1 : staffPartIds.length)
            - (staffPartIndex < 0 ? 0 : 1);
          within = room >= (staffPartIndex < 0 ? 1 : 0);
          if (within) {
            staffPartIndex = staffPartIndex < 0
              ? Math.max(staffPartIndex, -room) : Math.min(staffPartIndex, room);
          }
        }
        // A place a tie is holding is taken; this note fills on past it. The walk stops inside
        // the list, so the index is still in range when it ends.
        const reserved = reservedByStaff.get(staffNumber);
        if (within && reserved) {
          const step = staffPartIndex < 0 ? -1 : 1;
          const length = staffPartIds.length;
          while (reserved.has(slotOf(staffPartIndex, length))
            && slotOf(staffPartIndex + step, length) >= 0
            && slotOf(staffPartIndex + step, length) < length) staffPartIndex += step;
        }
        assignPart(note, within ? [...staffPartIds.at(staffPartIndex)] : [...padding],
          within ? staffPartIndex : null);

        if (melodyPartIds.length && note.partIds.some(partId => melodyPartIds.includes(partId))) {
          // Two-part songs have multiple melodies (example: A Child’s Prayer). Tag notes from both melodies, but choose the first for melodyNote, which is expected to be singular downstream.
          note.meiElement.setAttribute('ch-melody', '');
          note.isMelody = true;
          this._scoreData.features.hasMelodyInfo = true;
          if (!melodyNote) melodyNote = note;
        } else {
          note.isMelody = false;
        }
      }

      // Now that every sung note has its part, the cue notes written against them take the
      // same one. Not melodyNote, which stays the note the words are actually under.
      for (const [note, mate] of optionalCue) {
        assignPart(note, [...mate.partIds]);
        note.isMelody = mate.isMelody;
        if (note.isMelody) note.meiElement.setAttribute('ch-melody', '');
      }

      if (chordPositionIsAudible) this._scoreData.audibleChordPositions.push(chordPositionCounter);
      // Where it sits as templates write it ("13@1.5"), null with no measure: the singer's measure
      // (a pickup is `0`; one written in two sub-measures is still one) and the beat from its
      // start, rounded where a beat dividing quarter notes would repeat
      const measure = this._scoreData.measures?.[measureIndex];
      const beat = measure?.startQ == null ? null
        : this._qstampToTstamp(entry.qstamp, measure.startQ, measure.timeSignature[1]);
      const chordPositionInfo = {
        chordPosition: chordPositionCounter,
        startQ: entry.qstamp,
        endQ: null, // Added later
        durationQ: null, // Added later
        measureIndex: measureIndex,
        measureBeat: beat == null || measure.measureNumber == null ? null
          : `${measure.measureNumber}@${Math.round(beat * 1000) / 1000}`,
        notesAndRests: notesAndRests,
        melodyNote: melodyNote,
        isAudible: chordPositionIsAudible,
        isDownbeat: false, // Added later
        midiQpm: null, // Added later
        midiNotesByPitch: {}, // Added later
        midiStartTime: null, // Added later
        midiEndTime: null, // Added later
        midiDuration: null, // Added later
        expandedChordPositions: {}, // Added later
        isSingleLine: null, // Added later
      }
      this._scoreData.chordPositions.push(chordPositionInfo);
      if (previousChordPositionInfo) {
        previousChordPositionInfo.endQ = entry.qstamp;
        previousChordPositionInfo.durationQ = previousChordPositionInfo.endQ - previousChordPositionInfo.startQ;
      }
      previousChordPositionInfo = chordPositionInfo;
      chordPositionCounter += 1;
    }
    for (const elementId of offIds) {
      const elementInfo = this._scoreData.notesAndRestsById[elementId];
      if (!elementInfo) continue;
      elementInfo.endQ = entry.qstamp;
      elementInfo.durationQ = elementInfo.endQ - elementInfo.startQ;
    }
  }
  previousChordPositionInfo.endQ = vrvTimemap.at(-1).qstamp;
  previousChordPositionInfo.durationQ = previousChordPositionInfo.endQ - previousChordPositionInfo.startQ;

  // The beat a metronome stresses is the one a measure opens on. Waits for the chord positions,
  // which is why it isn't settled with the rest of the measures before this walk.
  for (const measure of this._scoreData.measures) {
    if (measure.firstChordPosition == null) continue;
    this._scoreData.chordPositions[measure.firstChordPosition].isDownbeat =
      measure.measureType !== 'partial-pickup';
  }
  return chordPositionCounter;
}

// The measure a sub-measure belongs to. What a caller usually wants: the number, the meter,
// the kind of measure and where it starts are all the measure's, while the sub-measure holds
// only how that measure happens to be written.
ChScore.prototype._measureOf = function (subMeasureId) {
  const subMeasure = this._scoreData.subMeasuresById?.[subMeasureId];
  return this._scoreData.measures?.[subMeasure?.measureIndex];
}

// What a scoreDef, staffDef, keySig, meterSig or clef puts in force from where it is written on,
// applied to `inForce` ({ timeSignature: [count, unit], keySignatureId, clefs }). The records and
// the expanded document are both read with this, so they agree on what is in force where.
ChScore.prototype._applyMeiDefinition = function (element, inForce) {
  if (element.matches('clef, staffDef')) {
    // A clef holds for its staff: set in a staffDef, or changed part-way through a measure.
    // `clefs` is replaced rather than changed, so the records can share it.
    const clef = this._clefOf(element);
    const staffNumber = element.closest('staff, staffDef')?.getAttribute('n');
    if (clef && staffNumber) inForce.clefs = { ...inForce.clefs, [staffNumber]: clef };
    if (element.matches('clef')) return;
  }
  inForce.keySignatureId = this._keySignatureIdOf(element) ?? inForce.keySignatureId;
  if (element.matches('keySig')) return;
  inForce.timeSignature = [
    Number.parseInt(element.getAttribute('count') ?? element.getAttribute('meter.count')
      ?? inForce.timeSignature[0]),
    Number.parseInt(element.getAttribute('unit') ?? element.getAttribute('meter.unit')
      ?? inForce.timeSignature[1]),
  ];
}

// The clef a <clef> element, or a staffDef's clef.* attributes, name: its attributes, or null
ChScore.prototype._clefOf = function (element) {
  const prefix = element.matches('clef') ? '' : 'clef.';
  const clef = Object.fromEntries(['shape', 'line', 'dis', 'dis.place']
    .map(name => [name, element.getAttribute(prefix + name)]).filter(([, value]) => value != null));
  return clef.shape ? clef : null;
}

// Record a <measure> a rebuild created -- a copy an expansion made of one of the score's -- so
// the rebuilt document can be read the same way the score is. It stands for the same music, so
// it keeps the source's place; `span` is where a range clipped it (its own startQ, endQ,
// durationQ and firstChordPosition). Its barline is settled with the rest in _updateMei.
ChScore.prototype._addRebuiltSubMeasure = function (element, sourceId, span = null) {
  const source = this._scoreData.subMeasuresById[sourceId];
  const subMeasureId = element.getAttribute('xml:id');
  if (!source || !subMeasureId) return;
  this._scoreData.subMeasuresById[subMeasureId] = { ...source, ...span, subMeasureId };
}

// The measures a run of sub-measures makes up, in order and numbered. A measure is sometimes
// written in more than one <measure> -- a section can close part-way through a measure and the
// next pick the rest up ("All Things Bright and Beautiful", where the chorus ends three beats
// in) -- so this is the one place that decides which of them belong together.
ChScore.prototype._measuresFrom = function (subMeasures) {
  const measures = [];
  subMeasures.forEach((subMeasure, index) => {
    // Grouping is settled before anything is split, so the sub-measure after this one is a
    // whole measure of the score, never a piece of one
    const previous = measures.at(-1);
    const [count, unit] = subMeasure.timeSignature;
    const completeDurationQ = count * (4 / unit);
    const nextDurationQ = subMeasures[index + 1]?.durationQ;
    const continues = previous != null
      // Only a measure still short of its meter, and in that meter: one already full is
      // complete, and the end of a 6/8 section and a 4/4 pickup after it are two measures
      && previous.timeSignature[0] === count && previous.timeSignature[1] === unit
      && previous.durationQ < completeDurationQ
      // An over-full sub-measure continues nothing; _optimizeMusicXml repairs those it can
      && subMeasure.durationQ < completeDurationQ
      // The score's last sub-measure is the pickdown, which closes a measure of its own
      && nextDurationQ != null
      && subMeasure.rightBarLine !== 'invis'
      // A short sub-measure that pairs with the measure after it is that one's near half
      && nextDurationQ + subMeasure.durationQ !== completeDurationQ;
    if (continues) {
      const measure = measures.at(-1);
      measure.subMeasureIds.push(subMeasure.subMeasureId);
      measure.endQ = subMeasure.endQ;
      measure.durationQ += subMeasure.durationQ;
      measure.rightBarLine = subMeasure.rightBarLine;
      measure.firstChordPosition ??= subMeasure.firstChordPosition;
    } else {
      measures.push({
        measureNumber: null, // Settled below, once every measure is known
        measureType: null,
        timeSignature: [...subMeasure.timeSignature],
        rightBarLine: subMeasure.rightBarLine, // As the score writes it, where its last sub-measure ends
        startQ: subMeasure.startQ,
        endQ: subMeasure.endQ,
        durationQ: subMeasure.durationQ,
        firstChordPosition: subMeasure.firstChordPosition,
        subMeasureIds: [subMeasure.subMeasureId],
      });
    }
  });

  // Each measure is full, or short of its meter: a pickup leading into a section or a pickdown
  // closing one. The first only leads in and the last only closes; one between closes a section
  // where a barline that means something, or a change of meter, follows it. Only a pickup the
  // score opens on is 0 -- the engraved @n is no use: scores here write "0", "X1", "X2".
  let counter = 0;
  measures.forEach((measure, index) => {
    const [count, unit] = measure.timeSignature;
    const next = measures[index + 1];
    const endsSection = !next
      || ['dbl', 'dbldashed', 'dbldotted', 'dblheavy', 'heavy', 'end', 'rptstart', 'rptend',
        'rptboth'].includes(measure.rightBarLine)
      || next.timeSignature[0] !== count || next.timeSignature[1] !== unit;
    if (measure.durationQ >= count * (4 / unit)) measure.measureType = 'full';
    else if (index > 0 && endsSection) measure.measureType = 'partial-pickdown';
    else measure.measureType = 'partial-pickup';
    measure.measureNumber = index === 0 && measure.measureType === 'partial-pickup'
      ? '0' : String(++counter);
  });
  return measures;
}

// Builds _scoreData.measures -- settled only after the walk above, since whether a sub-measure
// continues a measure depends on the one after it -- and writes each sub-measure's place, and its
// measure's number as @n, back onto it. `qstamps` places the pieces a split leaves behind,
// which have no timemap of their own.
ChScore.prototype._finalizeMeasures = function (elementsById, qstamps) {
  // Taken in document order rather than from the index, which keeps the order records were
  // added in. Anything asking after this walks measures[].subMeasureIds instead.
  const measureElements = Array.from(this._scoreData.meiParsed.querySelectorAll('measure'));
  const subMeasures = measureElements
    .map(element => this._scoreData.subMeasuresById[element.getAttribute('xml:id')]);
  const measures = this._measuresFrom(subMeasures);
  // Split what can be split, now that the grouping is settled: the pieces join the measure
  // they were cut from, so nothing has to work out again which <measure> elements go together.
  // A measure's own span is untouched -- the pieces only divide it.
  const incoming = this._incomingSpans(measureElements, elementsById);
  // A span's @tstamp2 counts <measure> elements, which a split adds to, and its beat from the
  // start of one a split may have divided -- so where each one ends is noted before anything
  // moves, and written back once everything has
  const tstamp2Ends = [];
  measureElements.forEach((element, index) => {
    for (const spanner of element.querySelectorAll(':scope > [tstamp2]')) {
      const [, measuresOn, beat] = spanner.getAttribute('tstamp2').match(CH_TSTAMP2) ?? [];
      const endElement = measureElements[index + Number(measuresOn)];
      if (endElement) tstamp2Ends.push({ spanner, endElement, endBeat: Number.parseFloat(beat) });
    }
  });
  const splits = new Map();
  for (const measure of measures) {
    const split = this._splitMeasure(measure, elementsById, qstamps, incoming);
    if (split) splits.set(split.element, split);
  }
  if (splits.size > 0) {
    const orderOf = new Map(Array.from(this._scoreData.meiParsed.querySelectorAll('measure'))
      .map((element, index) => [element, index]));
    for (const { spanner, endElement, endBeat } of tstamp2Ends) {
      // An end past the split point is in the piece now, counted from the piece's start
      const split = splits.get(endElement);
      const [element, beat] = split && endBeat > split.tstamp
        ? [split.piece, chRoundTstamp(endBeat - split.tstamp + 1)] : [endElement, endBeat];
      const measuresOn = orderOf.get(element) - orderOf.get(spanner.closest('measure'));
      spanner.setAttribute('tstamp2', `${measuresOn}m+${beat}`);
    }
  }
  measures.forEach((measure, measureIndex) => {
    measure.subMeasureIds.forEach((subMeasureId, subMeasureIndex) => {
      Object.assign(this._scoreData.subMeasuresById[subMeasureId],
        { measureIndex: measureIndex, subMeasureIndex: subMeasureIndex });
      elementsById.get(subMeasureId)?.setAttribute('n', measure.measureNumber);
    });
  });
  this._scoreData.measures = measures;
}

// Split a measure of more than four chord positions once, as near its middle as it splits
// cleanly -- one of more than six may cross a slur, tie, hairpin or word to get there -- and
// record the new piece. The measure keeps its number, span and first chord position. Returns
// the split made ({ element, piece, tstamp }), or nothing.
ChScore.prototype._splitMeasure = function (measure, elementsById, qstamps, incoming) {
  if (measure.startQ == null) return;
  const chordPositionCount = this._bisectLeft(qstamps, measure.endQ)
    - this._bisectLeft(qstamps, measure.startQ);
  if (chordPositionCount <= 4) return;

  // The point nearest the middle, among any of its sub-measures' points, as a qstamp, so it can
  // be picked however the measure happens to be written
  const middleQ = measure.startQ + (measure.durationQ / 2);
  const nearestToMiddle = (relaxed) => {
    let nearest = null;
    measure.subMeasureIds.forEach((subMeasureId, index) => {
      const subMeasure = this._scoreData.subMeasuresById[subMeasureId];
      const element = elementsById.get(subMeasureId);
      // A sub-measure that sounds nothing has no span to divide and nothing to divide at
      if (!element || subMeasure.startQ == null) return;
      // The meter the record was built with, which follows a change written anywhere before
      // it; [0, 0] where the score names none
      const meter = subMeasure.timeSignature[1] ? subMeasure.timeSignature : [4, 4];
      const tstamps = this._measureSplitTstamps(
        element, meter, incoming.get(element) ?? [], relaxed);
      for (const tstamp of tstamps) {
        const qstamp = this._tstampToQstamp(tstamp, subMeasure.startQ, subMeasure.endQ, meter[1]);
        if (!nearest || Math.abs(qstamp - middleQ) < Math.abs(nearest.qstamp - middleQ)) {
          nearest = { index, subMeasure, element, meter, tstamp, qstamp };
        }
      }
    });
    return nearest;
  };
  const inMiddleHalf = (point) => Math.abs(point.qstamp - middleQ) <= measure.durationQ / 4;
  let best = nearestToMiddle(false);
  if ((!best || !inMiddleHalf(best)) && chordPositionCount > 6) {
    const relaxed = nearestToMiddle(true);
    if (relaxed && inMiddleHalf(relaxed)) best = relaxed;
  }
  if (!best) return;

  const { index, subMeasure, element, meter, tstamp, qstamp } = best;
  const piece = this._splitSubMeasure(element, tstamp, meter, elementsById);
  // Everything the sub-measure's record holds, but for what the cut changes. A key can change
  // part-way through a measure, so the piece opens in whatever the first piece leaves in force.
  // So can a clef.
  const inForce = { keySignatureId: subMeasure.keySignatureId, clefs: subMeasure.clefs };
  for (const definition of element.querySelectorAll('keySig, clef')) this._applyMeiDefinition(definition, inForce);
  const record = {
    ...subMeasure,
    subMeasureId: piece.getAttribute('xml:id'),
    measureIndex: null, // Both settled by the walk in _finalizeMeasures
    subMeasureIndex: null,
    keySignatureId: inForce.keySignatureId,
    clefs: inForce.clefs,
    rightBarLine: piece.getAttribute('right') ?? 'single',
    // The sub-measure this was cut from, which is what tells a piece cut for wrapping from a
    // sub-measure the engraver wrote
    splitFrom: subMeasure.subMeasureId,
    // The span is worked out from where the sub-measure was cut rather than asked of Verovio
    // again: a second timemap would mean loading the document into it a second time, which is
    // the slowest thing this code does
    startQ: qstamp,
    durationQ: subMeasure.endQ - qstamp,
    firstChordPosition: this._bisectLeft(qstamps, qstamp),
  };
  // The sub-measure keeps its id and its first chord position, and now ends where the piece
  // begins
  subMeasure.endQ = qstamp;
  subMeasure.durationQ = qstamp - subMeasure.startQ;
  subMeasure.rightBarLine = 'invis';
  this._scoreData.subMeasuresById[record.subMeasureId] = record;
  elementsById.set(record.subMeasureId, piece);
  measure.subMeasureIds.splice(index + 1, 0, record.subMeasureId);
  return { element: element, piece: piece, tstamp: tstamp };
}

// What reaches into each of `measureElements` from an earlier one. A spanner (@endid or
// @tstamp2: a slur, tie, hairpin...) is written in the <measure> it starts in, so one ending
// further on is only seen from there. Each gets the spans reaching it: the event one ends on
// (`endEvent`), or the tstamp it is open until (`openUntil`; Infinity where it passes over).
ChScore.prototype._incomingSpans = function (measureElements, elementsById) {
  const indexOf = new Map(measureElements.map((element, index) => [element, index]));
  const incoming = new Map();
  const reach = (element, span) => {
    if (!incoming.has(element)) incoming.set(element, []);
    incoming.get(element).push(span);
  };
  const passOver = (fromIndex, toIndex, spanner) => {
    for (let index = fromIndex + 1; index < toIndex; index++) {
      reach(measureElements[index], { spanner: spanner, openUntil: Infinity });
    }
  };
  for (const [startIndex, measure] of measureElements.entries()) {
    for (const spanner of measure.querySelectorAll(':scope > [endid], :scope > [tstamp2]')) {
      const endEvent = elementsById.get(spanner.getAttribute('endid')?.substring(1));
      const endMeasure = endEvent?.closest('measure');
      if (endMeasure && endMeasure !== measure && indexOf.has(endMeasure)) {
        passOver(startIndex, indexOf.get(endMeasure), spanner);
        reach(endMeasure, { spanner: spanner, endEvent: endEvent });
      }
      // `<n>m+<beat>`: the span ends on that beat of the <measure> n on from this one
      const [, measuresOn, beat] =
        spanner.getAttribute('tstamp2')?.match(CH_TSTAMP2) ?? [];
      const target = measureElements[startIndex + Number(measuresOn)];
      if (Number(measuresOn) > 0 && target) {
        passOver(startIndex, startIndex + Number(measuresOn), spanner);
        reach(target, { spanner: spanner, openUntil: Number.parseFloat(beat) });
      }
    }
  }
  return incoming;
}

// A position in a measure built up from durations, rounded so the same beat reached two ways
// is the same number: a triplet's thirds are not exact in floating point, so 2 + ⅓ + ⅓ + ⅓ and
// 2 + 1 differ in the last place. Rounded where a position is used, never as it accumulates --
// rounding each third on the way compounds, and three of them no longer make one.
const chRoundTstamp = (tstamp) => Math.round(tstamp * 1e6) / 1e6;

// A @tstamp2: `<n>m+<beat>`, the beat of the <measure> n on from the one a span starts in
const CH_TSTAMP2 = /^(\d+)m\+([\d.]+)$/;

// Events a sub-measure is split between. mRest and mSpace stand for a whole measure, so they
// are re-cut to the piece they land in rather than moved into it.
const CH_SPLITTABLE_EVENTS = ['note', 'chord', 'rest', 'space', 'mRest', 'mSpace'];

// Where a barline can go inside a sub-measure, as tstamps from 1 -- more places for Verovio to
// wrap. Safe where every voice starts something, no beam, tuplet or spanner is open, and every
// lyric line starts a word; `relaxed` lets a slur, tie, hairpin or word be crossed too.
// `incoming` is what reaches in from an earlier <measure> (see _incomingSpans).
ChScore.prototype._measureSplitTstamps = function (measure, meter, incoming = [], relaxed = false) {
  // Slurs and ties are joined by @endid, which Verovio follows across a barline on its own; a
  // hairpin's @tstamp2 is rewritten once the splitting is done (see _finalizeMeasures)
  const isCrossable = (spanner) => relaxed && spanner.matches('slur, tie, hairpin');
  const [count, tstampUnit] = meter;

  // Walk each layer, recording where its events start, what is open across each of them, and
  // the syllables they carry. A beam or tuplet is open between its first and last event.
  const onsetsByLayer = [];
  const tstampById = new Map();
  const spanned = new Set(); // Tstamps a beam, tuplet or spanner is open across
  const sylTstampsByLine = new Map(); // Lyric line -> the tstamps it puts a syllable at
  const wordContinues = new Map(); // Lyric line -> tstamps whose syllable runs into the next
  const wordContinued = new Map(); // Lyric line -> tstamps whose syllable carries a word on
  for (const layer of measure.querySelectorAll('staff > layer')) {
    const onsets = new Map(); // Tstamp -> the event starting there
    let tstamp = 1;
    const walk = (container) => {
      const containerStart = tstamp;
      for (const element of container.children) {
        if (element.matches('beam, tuplet')) {
          walk(element);
          continue;
        }
        if (!CH_SPLITTABLE_EVENTS.includes(element.tagName)) continue;
        const at = chRoundTstamp(tstamp);
        onsets.set(at, element);
        tstampById.set(element, at);
        // A spanner can be attached to one note of a chord, which starts when the chord does
        for (const note of element.querySelectorAll('note')) tstampById.set(note, at);
        for (const syl of element.querySelectorAll('verse > syl')) {
          const line = syl.closest('verse').getAttribute('n');
          if (!sylTstampsByLine.has(line)) {
            sylTstampsByLine.set(line, new Set());
            wordContinues.set(line, new Set());
            wordContinued.set(line, new Set());
          }
          sylTstampsByLine.get(line).add(at);
          // @wordpos says where in its word a syllable falls: initial and medial both have
          // another syllable still to come, and medial and terminal one before them -- which
          // may be in an earlier <measure>
          const wordpos = syl.getAttribute('wordpos');
          if (['i', 'm'].includes(wordpos)) wordContinues.get(line).add(at);
          if (['m', 't'].includes(wordpos)) wordContinued.get(line).add(at);
        }
        tstamp += element.matches('mRest, mSpace')
          ? count : this._meiDurationTstamps(element, tstampUnit);
      }
      if (container.matches('beam, tuplet')) {
        for (const inner of onsets.keys()) {
          if (inner > chRoundTstamp(containerStart) && inner < chRoundTstamp(tstamp)) {
            spanned.add(inner);
          }
        }
      }
    };
    walk(layer);
    onsetsByLayer.push({
      onsets: onsets,
      end: chRoundTstamp(tstamp),
      // A voice resting the whole measure can be cut anywhere
      isWholeRest: [...onsets.values()].some(event => event.matches('mRest, mSpace')),
    });
  }

  // A spanner is open from where it starts to where it ends: after its start event or @tstamp,
  // and up to and including its end event, or up to its @tstamp2. One that ends in a later
  // <measure> reaches past this one, so everything after its start is spoken for.
  const onsets = [...new Set(onsetsByLayer.flatMap(layer => [...layer.onsets.keys()]))];
  const eventTstamp = (event) =>
    tstampById.get(event) ?? tstampById.get(event?.closest(CH_SPLITTABLE_EVENTS.join()));
  const block = (isOpen) => { for (const onset of onsets) if (isOpen(onset)) spanned.add(onset); };
  for (const spanner of measure.querySelectorAll(':scope > [endid], :scope > [tstamp2]')) {
    if (isCrossable(spanner)) continue;
    const eventOf = (reference) => reference
      && measure.querySelector(`[*|id="${reference.substring(1)}"]`);
    const start = Number.parseFloat(spanner.getAttribute('tstamp'))
      || eventTstamp(eventOf(spanner.getAttribute('startid')));
    if (!start) continue;
    const [, measuresOn, beat] =
      spanner.getAttribute('tstamp2')?.match(CH_TSTAMP2) ?? [];
    const endTstamp = spanner.hasAttribute('endid')
      ? eventTstamp(eventOf(spanner.getAttribute('endid'))) : null;
    if (endTstamp != null) block(onset => onset > start && onset <= endTstamp);
    else if (measuresOn === '0') block(onset => onset > start && onset < Number.parseFloat(beat));
    else block(onset => onset > start);
  }
  // What reaches in from an earlier <measure> is open from the start up to where it ends here
  for (const span of incoming) {
    if (isCrossable(span.spanner)) continue;
    const end = span.endEvent ? eventTstamp(span.endEvent) : null;
    if (span.endEvent) block(onset => end == null || onset <= end);
    else block(onset => onset < span.openUntil);
  }

  const splitTstamps = [];
  for (const candidate of onsets.sort((a, b) => a - b)) {
    if (candidate <= 1 || candidate >= 1 + count || spanned.has(candidate)) continue;
    // Every voice has to break here too: one still sounding would have to be cut and tied
    const everyLayerBreaks = onsetsByLayer.every(layer =>
      layer.onsets.has(candidate) || layer.end <= candidate || layer.isWholeRest);
    if (!everyLayerBreaks) continue;
    // Every lyric line has to start a new word here -- read from the syllable here, which
    // knows about a word begun in an earlier <measure>, and from the one before it
    const everyLineStartsAWord = relaxed || [...sylTstampsByLine].every(([line, tstamps]) => {
      if (!tstamps.has(candidate) || wordContinued.get(line).has(candidate)) return false;
      const previous = Math.max(...[...tstamps].filter(tstamp => tstamp < candidate), -1);
      return previous < 0 || !wordContinues.get(line).has(previous);
    });
    if (everyLineStartsAWord) splitTstamps.push(candidate);
  }
  return splitTstamps;
}

// Split one <measure> in two at `splitTstamp`, returning the new second piece. The element
// itself stays as the first piece, keeping its id and its left barline, and runs into the new
// one invisibly; the records, not the document, say they are one measure.
ChScore.prototype._splitSubMeasure = function (measure, splitTstamp, meter, elementsById) {
  const meiParsed = this._scoreData.meiParsed;
  const [count, tstampUnit] = meter;
  // Anything at or past the split is the piece's -- an end marker too, written one tstamp past
  // the last beat
  const inPiece = (tstamp) => chRoundTstamp(tstamp) >= splitTstamp;
  // How long a beam or tuplet runs, in tstamps
  const containerTstamps = (container) => {
    let tstamps = 0;
    for (const element of container.children) {
      if (element.matches('beam, tuplet')) tstamps += containerTstamps(element);
      else if (CH_SPLITTABLE_EVENTS.includes(element.tagName)) {
        tstamps += this._meiDurationTstamps(element, tstampUnit);
      }
    }
    return tstamps;
  };
  const pieceId = (element) => `${element.getAttribute('xml:id')}-split1`;

  const piece = this._createMeiElement(meiParsed, 'measure');
  this._setMeiId(piece, pieceId(measure));
  measure.parentNode.insertBefore(piece, measure.nextSibling);

  // Deal the contents of every layer out to the side of the split each event falls on. Nothing
  // straddles a split -- that is what made it a split -- so events move whole, and a beam or
  // tuplet moves with its first event.
  for (const staff of Array.from(measure.querySelectorAll(':scope > staff'))) {
    const staffPiece = this._createMeiElement(meiParsed, 'staff');
    staffPiece.setAttribute('n', staff.getAttribute('n'));
    this._setMeiId(staffPiece, pieceId(staff));
    piece.appendChild(staffPiece);
    for (const layer of Array.from(staff.querySelectorAll(':scope > layer'))) {
      const layerPiece = this._createMeiElement(meiParsed, 'layer');
      layerPiece.setAttribute('n', layer.getAttribute('n') || '1');
      this._setMeiId(layerPiece, pieceId(layer));
      staffPiece.appendChild(layerPiece);
      let tstamp = 1;
      for (const element of Array.from(layer.children)) {
        // A whole-measure rest stands for whatever the measure holds, so each side gets its
        // own, cut to its own length, rather than the original moving to one of them
        if (element.matches('mRest, mSpace')) {
          const sides = [[layer, splitTstamp - 1], [layerPiece, 1 + count - splitTstamp]];
          sides.forEach(([target, length], side) => {
            const replacement = this._createMeiElement(
              meiParsed, element.matches('mRest') ? 'rest' : 'space');
            if (side === 0) {
              for (const attribute of Array.from(element.attributes)) {
                replacement.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value);
              }
            } else {
              this._setMeiId(replacement, pieceId(element));
            }
            const { dur, dots } = this._meiDurationFor(length, tstampUnit);
            replacement.setAttribute('dur', String(dur));
            if (dots > 0) replacement.setAttribute('dots', String(dots));
            target.appendChild(replacement);
          });
          element.remove();
          tstamp += count;
          continue;
        }
        if (inPiece(tstamp)) layerPiece.appendChild(element);
        if (element.matches('beam, tuplet')) {
          tstamp += containerTstamps(element);
        } else if (CH_SPLITTABLE_EVENTS.includes(element.tagName)) {
          tstamp += this._meiDurationTstamps(element, tstampUnit);
        }
      }
    }
  }

  // Notation attached to the measure goes with the moment it is attached to, its @tstamp
  // counted from the piece's own start. @tstamp2 is left to _finalizeMeasures, which rewrites
  // every one once all the splitting is done.
  for (const element of Array.from(measure.children)) {
    if (element.matches('staff')) continue;
    const startId = element.getAttribute('startid')?.substring(1);
    const tstamp = Number.parseFloat(element.getAttribute('tstamp'));
    const moves = startId
      ? elementsById.get(startId)?.closest('measure') === piece
      : Number.isFinite(tstamp) && inPiece(tstamp);
    if (!moves) continue;
    if (Number.isFinite(tstamp)) {
      element.setAttribute('tstamp', String(chRoundTstamp(tstamp - splitTstamp + 1)));
    }
    piece.appendChild(element);
  }

  // The measure's right barline moves to the piece, which now ends it. @metcon is left alone:
  // it marks a measure the engraver or a range cut short, which a split piece is not.
  const rightBarLine = measure.getAttribute('right');
  measure.setAttribute('right', 'invis');
  if (rightBarLine) piece.setAttribute('right', rightBarLine);
  return piece;
}

// Number every <measure> in the finished document the way _finalizeMeasures numbers the
// score's own -- an introduction and the passes an expansion made included -- and draw the
// barline between each two: double where one pass gives way to the next, hidden between two
// pieces of one measure.
ChScore.prototype._renumberMeasures = function (meiParsed) {
  // Which pass through the song a <measure> is in: the introduction, or one playthrough of an
  // expanded score -- the same for every <measure> of a score that is not expanded
  const passOf = (element) => (element.closest('section[type="introduction"]')
    ? 'introduction' : element.closest('[ch-iteration]')?.getAttribute('ch-iteration') ?? '');

  // Every <measure> here has a record, so which belong together is read off the records: two in
  // a row are one measure where they are consecutive pieces of one of the score's. A copy whose
  // source doesn't follow the one before it -- a range boundary -- opens a measure.
  const measures = [];
  let before = null;
  for (const element of meiParsed.querySelectorAll('measure')) {
    const subMeasure = this._scoreData.subMeasuresById[element.getAttribute('xml:id')];
    if (!subMeasure) return;
    const previous = measures.at(-1);
    const continues = previous != null
      && subMeasure.subMeasureIndex === previous.subMeasureIndex + 1
      && subMeasure.measureIndex === previous.measureIndex;
    // The barline before this <measure>: a double where one pass gives way to the next, and
    // none between two pieces of one measure -- unless the one written there already says more,
    // a repeat or a final bar. A pass change wins where a measure runs on across one.
    const written = before?.getAttribute('right') ?? null;
    if (before && passOf(before) !== passOf(element) && !element.hasAttribute('left')) {
      if ([null, 'single', 'invis'].includes(written)) before.setAttribute('right', 'dbl');
    } else if (continues && [null, 'single'].includes(written)) {
      before.setAttribute('right', 'invis');
    }
    before = element;
    if (continues) {
      previous.durationQ += subMeasure.durationQ;
      previous.subMeasureIndex = subMeasure.subMeasureIndex;
      previous.elements.push(element);
    } else {
      measures.push({
        timeSignature: [...subMeasure.timeSignature],
        durationQ: subMeasure.durationQ,
        measureIndex: subMeasure.measureIndex,
        subMeasureIndex: subMeasure.subMeasureIndex,
        elements: [element],
      });
    }
  }
  if (measures.length === 0) return;

  // The same rule the score's own measures are numbered by: a pickup the document opens on --
  // a first measure short of its meter -- is 0, and every measure after it takes the next number
  let counter = 0;
  measures.forEach((measure, index) => {
    const [count, unit] = measure.timeSignature;
    const opensOnPickup = index === 0 && measure.durationQ < count * (4 / unit);
    const measureNumber = opensOnPickup ? '0' : String(++counter);
    for (const element of measure.elements) element.setAttribute('n', measureNumber);
  });
}


// Soprano, alto, tenor or bass, numbered where the part divides ('soprano-1')
const CH_SATB_PART = /^(soprano|alto|tenor|bass)(-\d+)?$/;
// The parts that play the whole score rather than sitting at one staff part index
const CH_WHOLE_SCORE_PARTS = ['instrumental', 'accompaniment'];

// The parts sounding on a staff at a chord position, as a list of lists indexed by staff
// part index, whichever of them carry the tune, and whichever play the whole score rather
// than sitting at one index. `cache` is supplied by the caller and keyed by chord position
// and staff, since the answer only changes where the parts do.
ChScore.prototype._staffPartIds = function (staffNumber, chordPosition, parts, cache) {
  const cacheKey = `${chordPosition}:${staffNumber}`;
  const cached = cache.get(cacheKey);
  if (cached) return [cached[0].map(staffPartIds => [...staffPartIds]), cached[1], cached[2]];

  const partIdsDict = { 1: [], 2: [], 3: [], 4: [] };
  const fullPartIds = [];
  // Whichever parts carry the tune on this staff at this chord position, under whatever
  // name ('alto' where the tune has moved down a voice). Not _scoreData.twoPartMelodyPartIds,
  // which is the whole score's 'Two-Part' answer and holds only part-N.
  const melodyPartIds = [];
  let autoPlacementCounter = 1;

  for (const part of parts) {
    const partId = part.partId;
    let chordPositionRefInfo = null;
    const refChordPositions = Object.keys(part.chordPositionRefs);
    for (let rcp = refChordPositions.length - 1; rcp >= 0; rcp--) {
      if (refChordPositions[rcp] <= chordPosition) {
        chordPositionRefInfo = part.chordPositionRefs[refChordPositions[rcp]];
        break;
      }
    }
    if (!chordPositionRefInfo || !chordPositionRefInfo.staffNumbers.includes(staffNumber)) {
      continue;
    }

    if ([1, 2, 3, 4].includes(part.placement)) {
      partIdsDict[part.placement].push(partId);
    } else if (part.placement === 'full') {
      fullPartIds.push(partId);
    } else if (part.placement === 'auto') {
      if (CH_WHOLE_SCORE_PARTS.includes(partId)) {
        fullPartIds.push(partId);
      } else {
        partIdsDict[autoPlacementCounter].push(partId);
        autoPlacementCounter += 1;
      }
    }
    if (chordPositionRefInfo.isMelody) melodyPartIds.push(partId);
  }

  // Convert part IDs dict to a list of lists, and remove empty lists at the end
  const partIds = Object.values(partIdsDict);

  // A four-part hymn printed on two staves has no accompaniment of its own: the keyboard
  // plays the voices, so every note on such a staff is the accompaniment as well as its own
  // part. Asked per staff, so the SA and TB staves under a descant still get it while the
  // descant's own staff does not, but skipped wherever the score writes an accompaniment on
  // staves of its own. Emptied of its trailing places first, so the staff keeps the length
  // its part indexes are written for.
  const allSatb = partIds.some(ids => ids.length)
    && partIds.every(ids => ids.every(id => CH_SATB_PART.test(id)))
    && !parts.some(part => part.placement === 'full'
      || CH_WHOLE_SCORE_PARTS.includes(part.partId));
  if (allSatb) {
    while (partIds.length > 1 && partIds.at(-1).length === 0) partIds.pop();
    fullPartIds.push(this._scoreData.features.hasLyrics ? 'accompaniment' : 'instrumental');
  }

  // Both passes are needed: the append between them gives the second one different lists
  for (const fullPartId of fullPartIds) {
    for (const staffPartIds of partIds) staffPartIds.push(fullPartId);
  }
  while (partIds.length > 1 && partIds.at(-1).length === 0) partIds.pop();

  // Only the first is copied; the other two are the cached arrays themselves, so a caller
  // that pushed into either would poison every later hit
  cache.set(cacheKey, [partIds, melodyPartIds, fullPartIds]);
  return [partIds.map(cachedPartIds => [...cachedPartIds]), melodyPartIds, fullPartIds];
}

// Mark help text and settle verse numbers on the score's lyric elements. One walk over the
// <verse> elements serves both: the second half regroups the survivors by the verse number
// the first half just assigned, rather than querying the document again.
ChScore.prototype._normalizeLyricElements = function (meiParsed) {
  const lyricElementsByStaffAndLine = new Map();
  const staffNumberOf = new Map();
  for (const lyricElement of meiParsed.querySelectorAll('verse')) {
    const staffNumber = lyricElement.closest('staff')?.getAttribute('n') ?? '';
    staffNumberOf.set(lyricElement, staffNumber);
    const key = `${staffNumber}.${lyricElement.getAttribute('n')}`;
    if (!lyricElementsByStaffAndLine.has(key)) lyricElementsByStaffAndLine.set(key, []);
    lyricElementsByStaffAndLine.get(key).push(lyricElement);
  }

  this._markHelpTextLyrics(lyricElementsByStaffAndLine);
  this._normalizeLyricVerseNumbers(meiParsed, lyricElementsByStaffAndLine, staffNumberOf);
}

// Parenthesized text that helps a singer rather than being sung: a pronunciation guide on
// its own lyric line ("(grah-see-ahs)" under "Gracias." in "Children All over the World"),
// or a performance label elided onto a verse's first syllable ("(Girls)" in "Love Is Spoken
// Here"). Marked @ch-help-text -- on the verse for a whole line, on the syllable for a
// label sharing its verse with sung words -- and skipped everywhere the words are read.
// A whole parenthesized group, since a syllable's own parentheses open and close on
// different syllables ("(grah" / "see-" / "ahs)")
const CH_PARENTHESIZED = /\([^)]*\)/g;
// A verse marker in parentheses: "(3.)" printed over a repeat's pickup names the verse it
// leads into, so it isn't help text
const CH_PARENTHESIZED_MARKER = /^\(\s*\d+\s*[.)]?\s*\)$/;
ChScore.prototype._markHelpTextLyrics = function (lyricElementsByStaffAndLine) {
  // A whole lyric line of nothing but parentheses, on a staff that has another line to
  // sing. A staff whose every line reads that way is taken at face value instead.
  const helpLineKeys = new Set();
  for (const [key, lyricElements] of lyricElementsByStaffAndLine) {
    const lineText = lyricElements
      .flatMap(lyricElement => [...lyricElement.querySelectorAll('syl:not(:empty)')])
      .map(syl => syl.textContent.trim()).join(' ');
    if (!lineText.includes('(')) continue;
    if (/[\p{L}\p{N}]/u.test(lineText.replace(CH_PARENTHESIZED, ''))) continue;
    helpLineKeys.add(key);
  }
  const countByStaff = (keys) => {
    const counts = new Map();
    for (const key of keys) {
      const staffNumber = key.split('.')[0];
      counts.set(staffNumber, (counts.get(staffNumber) ?? 0) + 1);
    }
    return counts;
  };
  const helpLinesOnStaff = countByStaff(helpLineKeys);
  const linesOnStaff = countByStaff(lyricElementsByStaffAndLine.keys());
  for (const key of helpLineKeys) {
    const staffNumber = key.split('.')[0];
    if (helpLinesOnStaff.get(staffNumber) === linesOnStaff.get(staffNumber)) continue;
    for (const lyricElement of lyricElementsByStaffAndLine.get(key)) lyricElement.setAttribute('ch-help-text', '');
  }

  // A label elided onto the first syllable of a verse that goes on to be sung
  for (const [key, lyricElements] of lyricElementsByStaffAndLine) {
    if (helpLineKeys.has(key)) continue;
    for (const [index, lyricElement] of lyricElements.entries()) {
      const syls = [...lyricElement.querySelectorAll('syl:not(:empty)')];
      if (syls.length < 2) continue;
      const text = syls[0].textContent.trim();
      if (!/^\([^()]*\)$/.test(text) || CH_PARENTHESIZED_MARKER.test(text)) continue;
      syls[0].setAttribute('ch-help-text', '');

      // The label's own italics get engraved onto the syllable elided with it, which is a
      // question of styling rather than of what the word is. Moved back onto the label,
      // unless the line carries on styled -- there the emphasis belongs to the words.
      const nextSyl = lyricElements[index + 1]?.querySelector('syl:not(:empty)');
      if (nextSyl?.getAttribute('fontstyle') || nextSyl?.getAttribute('fontweight')) continue;
      for (const syl of syls.slice(1)) {
        syl.removeAttribute('fontstyle');
        syl.removeAttribute('fontweight');
      }
    }
  }

  this._rankVerseLines([...lyricElementsByStaffAndLine.values()].map(lyricElements => lyricElements[0]));
}

// Which verse each row is, counting help text out: a verse under a pronunciation guide on row 2
// is on row 3 and is verse 2. Ranked over the score's rows rather than each staff's.
// `verseNumbersByLineId` names lines the rows can't: see _normalizeLyricLineNumbers.
ChScore.prototype._rankVerseLines = function (lyricElements, verseNumbersByLineId = null) {
  const sungRows = new Set();
  for (const lyricElement of lyricElements) {
    if (lyricElement.hasAttribute('ch-help-text')) continue;
    const row = Number.parseInt(lyricElement.getAttribute('n'));
    if (!Number.isNaN(row)) sungRows.add(row);
  }
  this._verseNumbersByLineNumber = new Map([...sungRows]
    .sort((a, b) => a - b).map((row, index) => [row, index + 1]));
  this._verseNumbersByLineId = verseNumbersByLineId;
}

// Which verse a lyric line is, by its id: its row ("1.3", under a pronunciation guide on row
// 2), ranked with help text counted out (verse 2), unless the id is named outright. A row the
// ranking hasn't seen keeps its number; a missing id gives NaN.
ChScore.prototype._verseLineNumber = function (lyricLineId) {
  const verseNumber = this._verseNumbersByLineId?.get(lyricLineId);
  if (verseNumber !== undefined) return verseNumber;
  const lineNumber = Number.parseInt(String(lyricLineId ?? '').split('.')[1]);
  return this._verseNumbersByLineNumber?.get(lineNumber) ?? lineNumber;
}

// Number lyric lines by their order on the page, per stretch of music (an MEI section with its
// endings), and label the words every verse sings as lyric@name="chorus" would. Rewrites @n,
// which the lyric line ids are read off:
// - stacked melody lines move up together so the lowest is 1
// - a line never stacked beside ones that are, or one line singing alone for a while outside
//   the endings, is printed centered: line 1, labelled a chorus over any name but "verse"
// - in a stretch with nothing stacked, a line keeps the number and label it had just before,
//   or starts at 1; a staff with no melody numbers its own lines from 1
ChScore.prototype._normalizeLyricLineNumbers = function (melodyLayers = this._melodyLayerByStaffAndChordPosition()) {
  // Each measure's stretch of music: an MEI section together with the endings that follow it
  const stretchOf = new Map();
  let stretch = -1;
  let section = null;
  for (const measure of this._scoreData.meiParsed.querySelectorAll('measure')) {
    const container = measure.closest('ending, section');
    if (stretch === -1 || (container?.tagName !== 'ending' && container !== section)) {
      stretch += 1;
      section = container;
    }
    stretchOf.set(measure, stretch);
  }
  // Each lyric element's chord position, and whether it is in an ending, read once
  const chordPositionOf = new Map();
  const inEnding = new Set();

  // stretch -> "staff.row" -> the line's elements and where it sings. Words on a part other than
  // the melody are a line of their own even on the melody's row ("It Is Well with My Soul"
  // engraves the parts' echo on verse 2's row), so they never count as a verse singing.
  const linesByStretch = new Map();
  for (const lyricElement of this._scoreData.meiParsed.querySelectorAll('verse')) {
    const key = stretchOf.get(lyricElement.closest('measure')) ?? -1;
    const staff = lyricElement.closest('staff')?.getAttribute('n') ?? '';
    const row = Number.parseInt(lyricElement.getAttribute('n'));
    if (Number.isNaN(row)) continue;
    const noteOrChord = lyricElement.closest('[ch-chord-position]');
    chordPositionOf.set(lyricElement, Number.parseInt(noteOrChord?.getAttribute('ch-chord-position')));
    if (lyricElement.closest('ending')) inEnding.add(lyricElement);
    const help = lyricElement.hasAttribute('ch-help-text');
    const secondary = !help && Boolean(noteOrChord) && !this._singsMelodyWords(noteOrChord, melodyLayers);
    if (!linesByStretch.has(key)) linesByStretch.set(key, new Map());
    const lines = linesByStretch.get(key);
    const id = `${staff}.${row}${help ? 'h' : secondary ? 's' : ''}`;
    if (!lines.has(id)) {
      lines.set(id, { id, staff, row, help, secondary, elements: [], sungAt: new Set() });
    }
    const line = lines.get(id);
    line.elements.push(lyricElement);
    // Only sung syllables say where a line sings; a melisma's closing stub doesn't
    if (help || lyricElement.textContent.trim() === '') continue;
    const chordPosition = chordPositionOf.get(lyricElement);
    if (!Number.isNaN(chordPosition)) line.sungAt.add(chordPosition);
  }

  const isMelody = (line) => !line.help && !line.secondary && line.sungAt.size > 0;
  const overlaps = (line, other) => {
    for (const chordPosition of line.sungAt) if (other.sungAt.has(chordPosition)) return true;
    return false;
  };

  const rowOf = new Map();
  const shared = new Set();
  const setRow = (elements, row, isShared = false) => {
    for (const lyricElement of elements) {
      rowOf.set(lyricElement, row);
      if (isShared) shared.add(lyricElement);
    }
  };
  // The stretch before's melody lines, by engraved staff and row: the number each ended on, and
  // whether it ended labelled
  let carried = new Map();
  for (const key of [...linesByStretch.keys()].sort((a, b) => a - b)) {
    const lines = [...linesByStretch.get(key).values()];
    const melody = lines.filter(isMelody);
    // Each staff numbers its own lines: lines on different staves are never drawn one above
    // the other (a two-part song engraves part 2's words as line 2)
    const linesByStaff = this._groupBy(lines, line => line.staff);
    const melodyStaves = new Set(melody.map(line => line.staff));
    for (const melodyStaff of melodyStaves) {
      const staffLines = linesByStaff.get(melodyStaff);
      const staffMelody = staffLines.filter(isMelody);
      const stacked = new Set(staffMelody.filter(line => staffMelody.some(other => other !== line && overlaps(line, other))));

      if (stacked.size > 0) {
        const shift = Math.min(...staffLines.map(line => line.row)) - 1;
        for (const line of staffLines) setRow(line.elements, line.row - shift);
        for (const line of staffMelody) if (!stacked.has(line)) setRow(line.elements, 1, true);

        // One line singing alone for a while, outside the endings. Only on one staff: a two-part
        // song's parts take turns singing alone without either being everyone's words.
        if (melodyStaves.size === 1) {
          const singing = new Map();
          for (const line of staffMelody) {
            for (const lyricElement of line.elements) {
              const chordPosition = chordPositionOf.get(lyricElement);
              if (!line.sungAt.has(chordPosition) || inEnding.has(lyricElement)) continue;
              if (!singing.has(chordPosition)) singing.set(chordPosition, new Set());
              singing.get(chordPosition).add(line);
            }
          }
          // The chord positions one line sings alone in a row, and that line
          let run = [];
          let runLine = null;
          const closeRun = () => {
            if (runLine && stacked.has(runLine)) {
              const [from, to] = [run[0], run.at(-1)];
              const inRun = runLine.elements.filter(lyricElement => !inEnding.has(lyricElement)
                && chordPositionOf.get(lyricElement) >= from && chordPositionOf.get(lyricElement) <= to);
              const first = inRun.find(lyricElement => chordPositionOf.get(lyricElement) === from
                && lyricElement.textContent.trim() !== '');
              if (this._isSharedRun(run.length, first)) setRow(inRun, 1, true);
            }
            run = [];
            runLine = null;
          };
          for (const chordPosition of [...singing.keys()].sort((a, b) => a - b)) {
            const here = singing.get(chordPosition);
            const alone = here.size === 1 ? here.values().next().value : null;
            if (alone !== runLine) closeRun();
            if (alone) {
              run.push(chordPosition);
              runLine = alone;
            }
          }
          closeRun();
        }

        // A lone line in an ending for one pass carries that pass's verse, the pass-th stacked line,
        // whether @n is its row or its verse. Only where that verse sings up to the endings and
        // another ending stacks its verses: elsewhere it can be words every pass shares.
        const staffElements = staffMelody.flatMap(line => line.elements);
        const endingElements = this._groupBy(staffElements.filter(lyricElement => inEnding.has(lyricElement)),
          lyricElement => lyricElement.closest('ending'));
        if (endingElements.size < 2) continue;
        const isSung = (lyricElement) => lyricElement.textContent.trim() !== '';
        const sungRows = new Map([...endingElements].map(([ending, elements]) =>
          [ending, new Set(elements.filter(isSung).map(lyricElement => rowOf.get(lyricElement)))]));
        const stackingEndings = [...sungRows].filter(([, rows]) => rows.size > 1).map(([ending]) => ending);
        if (stackingEndings.length === 0) continue;
        const stackedRows = [...new Set([...stacked].map(line => rowOf.get(line.elements[0])))].sort((a, b) => a - b);
        const firstEnding = Math.min(...[...endingElements.values()].flat().map(lyricElement => chordPositionOf.get(lyricElement)));
        const sungBefore = staffElements.filter(lyricElement => !inEnding.has(lyricElement)
          && isSung(lyricElement) && chordPositionOf.get(lyricElement) < firstEnding);
        const lastBefore = Math.max(...sungBefore.map(lyricElement => chordPositionOf.get(lyricElement)));
        const rowsBefore = new Set(sungBefore.filter(lyricElement => chordPositionOf.get(lyricElement) === lastBefore)
          .map(lyricElement => rowOf.get(lyricElement)));
        for (const [ending, elements] of endingElements) {
          const passes = (ending.getAttribute('n') ?? '').match(/\d+/g) ?? [];
          const targetRow = passes.length === 1 ? stackedRows[Number(passes[0]) - 1] : undefined;
          const rows = sungRows.get(ending);
          if (targetRow === undefined || !rowsBefore.has(targetRow) || rows.size !== 1 || rows.has(targetRow)
            || !stackingEndings.some(other => other !== ending)
            || elements.some(lyricElement => isSung(lyricElement) && lyricElement.getAttribute('label') === 'chorus')) continue;
          // Not onto a row another verse on the same note already holds
          const collides = elements.some(lyricElement => Array.from(lyricElement.parentElement.children).some(other =>
            other !== lyricElement && other.matches('verse') && isSung(other) && rowOf.get(other) === targetRow));
          if (!collides) setRow(elements.filter(lyricElement => rows.has(rowOf.get(lyricElement))), targetRow);
        }
      } else {
        for (const line of staffMelody) {
          const before = carried.get(line.id);
          setRow(line.elements, before?.row ?? 1, before?.shared ?? false);
        }
      }
    }

    // A staff numbers its own lines from 1, whether or not it carries the tune: a staff that
    // does has rows spoken for, so the words beside it come down only to the first rows the
    // melody isn't using. The shift is uniform, so a gap the engraving made survives it.
    for (const staff of new Set(lines.map(line => line.staff))) {
      const secondary = lines.filter(line => line.staff === staff && line.secondary && line.sungAt.size > 0);
      if (secondary.length === 0) continue;
      const rowNow = (line) => rowOf.get(line.elements[0]) ?? line.row;
      const taken = new Set(melody.filter(line => line.staff === staff).map(rowNow));
      // On a staff of its own, a line never stacked beside another is printed on line 1, as a
      // melody line is (a descant's chorus under its verses in "Mary's Lullaby")
      const alone = new Set(taken.size > 0 ? [] : secondary.filter(line => !secondary.some(other => other !== line && overlaps(line, other))));
      for (const line of alone) setRow(line.elements, 1);
      const shifted = secondary.filter(line => !alone.has(line));
      let shift = Math.min(...shifted.map(rowNow)) - 1;
      while (shift > 0 && shifted.some(line => taken.has(rowNow(line) - shift))) shift -= 1;
      if (shift > 0) for (const line of shifted) setRow(line.elements, rowNow(line) - shift);
    }

    carried = new Map(melody.map(line => {
      const last = line.elements.at(-1);
      return [line.id, { row: rowOf.get(last) ?? line.row, shared: shared.has(last) }];
    }));
  }

  // A two-part song's part N sings verse N, which each staff numbering from 1 loses. A part's
  // staff with one line takes its verse from the parts' order, so @n as the row ("1") and @n as
  // the label ("2") agree. A staff stacking several lines ('PC+PC' in "Jesus, Lover of My Soul")
  // keeps the verse its engraved row was.
  const isTwoPart = this._scoreData.features?.hasTwoPartMelody;
  const verseNumbersByLineId = isTwoPart ? new Map() : null;
  const partVerseByStaff = new Map();
  if (isTwoPart) {
    const rowsByStaff = new Map();
    for (const line of [...linesByStretch.values()].flatMap(lines => [...lines.values()])) {
      if (!isMelody(line)) continue;
      if (!rowsByStaff.has(line.staff)) rowsByStaff.set(line.staff, new Set());
      for (const lyricElement of line.elements) rowsByStaff.get(line.staff).add(rowOf.get(lyricElement) ?? line.row);
    }
    const partsByStaff = new Map();
    this._scoreData.twoPartMelodyPartIds.forEach((partId, index) => {
      for (const ref of Object.values(this._scoreData.partsById[partId]?.chordPositionRefs ?? {})) {
        if (!ref.isMelody) continue;
        for (const staff of (ref.staffNumbers ?? []).map(String)) {
          if (!partsByStaff.has(staff)) partsByStaff.set(staff, new Set());
          partsByStaff.get(staff).add(index + 1);
        }
      }
    });
    for (const [staff, verses] of partsByStaff) {
      if (verses.size === 1 && rowsByStaff.get(staff)?.size === 1) partVerseByStaff.set(staff, [...verses][0]);
    }
  }
  const moved = [];
  for (const [lyricElement, row] of rowOf) {
    if (isTwoPart && !lyricElement.hasAttribute('ch-help-text')) {
      const staff = lyricElement.closest('staff')?.getAttribute('n');
      verseNumbersByLineId.set(`${staff}.${row}`, partVerseByStaff.get(staff)
        ?? this._verseLineNumber(`${staff}.${lyricElement.getAttribute('n')}`));
    }
    if (String(row) !== lyricElement.getAttribute('n')) {
      lyricElement.setAttribute('n', row);
      moved.push(lyricElement);
    }
    // An engraving that names its lines calls them "verse" or "chorus", and can get it wrong
    // ("Far, Far Away on Judea's Plains" names its chorus a verse), so "verse" doesn't outrank
    // what the page shows; any other name does
    const label = lyricElement.getAttribute('label');
    if (shared.has(lyricElement) && (!label || label === 'verse')) lyricElement.setAttribute('label', 'chorus');
  }
  // A melisma's closing stub on the row a line moved to, on the same note, ends the extender
  // that line's own syllable now ends; two lyric elements can't share one row
  for (const lyricElement of moved) {
    if (lyricElement.textContent.trim() === '') continue;
    for (const other of Array.from(lyricElement.parentElement?.children ?? [])) {
      if (other !== lyricElement && other.matches('verse') && other.textContent.trim() === ''
        && other.getAttribute('n') === lyricElement.getAttribute('n')) other.remove();
    }
  }

  this._rankVerseLines(this._scoreData.meiParsed.querySelectorAll('verse'), verseNumbersByLineId);
}

// Clean up verse numbers that were engraved as part of a lyric syllable
// Example: "Venid a Mí" (Spanish Hymns #61)
const CH_INLINE_VERSE_NUMBER = /^\s*\(?(\d+\s*[.)])\s*/;
ChScore.prototype._normalizeLyricVerseNumbers = function (meiParsed, lyricElementsByStaffAndLine, staffNumberOf) {
  // Regrouped from the walk in _normalizeLyricElements, by the verse number
  // _markHelpTextLyrics just assigned rather than by the engraved line
  const lyricElementsByStaff = new Map();
  // Keyed "staff.n", the form the lyric line ids will take
  for (const [lyricLineId, lyricElements] of lyricElementsByStaffAndLine) {
    const lineNumber = this._verseLineNumber(lyricLineId);
    if (Number.isNaN(lineNumber)) continue;
    for (const lyricElement of lyricElements) {
      if (lyricElement.hasAttribute('ch-help-text')) continue;
      if (lyricElement.textContent.trim() === '') continue;
      const staffNumber = staffNumberOf.get(lyricElement);
      if (!lyricElementsByStaff.has(staffNumber)) lyricElementsByStaff.set(staffNumber, new Map());
      const lyricElementsByLineNumber = lyricElementsByStaff.get(staffNumber);
      if (!lyricElementsByLineNumber.has(lineNumber)) lyricElementsByLineNumber.set(lineNumber, []);
      lyricElementsByLineNumber.get(lineNumber).push(lyricElement);
    }
  }

  // What names a line as its own verse: a label already carrying the number, or the number
  // engraved into the line's first syllable. One score can do both — Verovio reads a
  // number elided onto the first word as a label, but not one written into the word itself
  // ("2." on line 3 of "Feliz Cumpleaños", against "1.“Fe" on line 1).
  const inlineNumberMatch = (lyricElements) => {
    const syl = lyricElements?.[0].querySelector('syl:not(:empty)');
    return (syl && CH_INLINE_VERSE_NUMBER.exec(syl.textContent)) || null;
  };
  const numberOf = (lyricElements, lineNumber) => {
    const label = lyricElements?.[0].querySelector('label');
    if (label) return this._markerNumber(label.textContent);
    const match = inlineNumberMatch(lyricElements);
    return match ? Number.parseInt(match[1]) : null;
  };

  for (const lyricElementsByLineNumber of lyricElementsByStaff.values()) {
    // The verses run from the first line, and what follows them is unnumbered — a chorus
    // printed on its own lyric line. A number appearing again after the run says the lines
    // aren't verse numbers at all, so nothing is moved.
    let numberedLines = 0;
    while (numberOf(lyricElementsByLineNumber.get(numberedLines + 1), numberedLines + 1)
      === numberedLines + 1) numberedLines++;
    if (numberedLines === 0) continue;
    let hasNumberAfterVerses = false;
    for (let lineNumber = numberedLines + 1; lineNumber <= lyricElementsByLineNumber.size; lineNumber++) {
      if (numberOf(lyricElementsByLineNumber.get(lineNumber), lineNumber) !== null) {
        hasNumberAfterVerses = true;
      }
    }
    if (hasNumberAfterVerses) continue;

    // Each stanza's number moves out of the syllable it was engraved in
    for (const [lineNumber, lyricElements] of lyricElementsByLineNumber) {
      if (lineNumber > numberedLines) continue;
      for (const lyricElement of lyricElements) {
        if (lyricElement.querySelector('label')) continue;
        const syl = lyricElement.querySelector('syl:not(:empty)');
        const match = syl && CH_INLINE_VERSE_NUMBER.exec(syl.textContent);
        if (!match) continue;
        const labelElement = this._createMeiElement(meiParsed, 'label');
        labelElement.textContent = match[1].replace(/\s+/g, '');
        lyricElement.insertBefore(labelElement, lyricElement.firstChild);
        syl.textContent = syl.textContent.slice(match[0].length);
      }
    }
  }
}

// Move the melody's words onto the melody itself, for showMelodyOnly to keep when it strips
// everything else away: a lower voice carrying the tune ('SATB#A') keeps its words engraved
// on the voice above, which is about to go. Those are the verses not marked secondary that
// sit off the melody.
ChScore.prototype._moveMelodyLyricsOntoMelody = function () {
  const melodyByChordPosition = new Map();
  const melodyRests = new Set();
  for (const element of this._scoreData.meiParsed.querySelectorAll(':is(note, rest)[ch-melody]')) {
    const chordPosition = Number.parseInt(element.getAttribute('ch-chord-position'));
    if (Number.isNaN(chordPosition)) continue;
    // The chord, when there is one: a note inside it is removed, but the chord stays
    if (element.matches('rest')) melodyRests.add(chordPosition);
    else if (!melodyByChordPosition.has(chordPosition)) melodyByChordPosition.set(chordPosition, element.closest('chord') ?? element);
  }

  const melodyLayers = this._melodyLayerByStaffAndChordPosition();
  const lyricElementsByChordPosition = new Map();
  for (const lyricElement of this._scoreData.meiParsed.querySelectorAll(':is(note, chord) verse:not([ch-secondary])')) {
    const holder = lyricElement.closest('note, chord');
    if (this._carriesMelody(holder)) continue;
    // A melisma's closing stub is never marked, so it is asked what its words were: it goes
    // with them when they are the melody's
    const isStub = !lyricElement.hasAttribute('ch-lyric-line-id') && !lyricElement.hasAttribute('ch-help-text');
    if (isStub && !this._isAboveMelody(holder, melodyLayers)) continue;
    const chordPosition = Number.parseInt(holder.getAttribute('ch-chord-position'));
    if (!lyricElementsByChordPosition.has(chordPosition)) lyricElementsByChordPosition.set(chordPosition, []);
    lyricElementsByChordPosition.get(chordPosition).push(lyricElement);
  }

  const lateEntry = this._lateMelodyLyricTargets(melodyByChordPosition, melodyRests, lyricElementsByChordPosition);
  for (const [chordPosition, lyricElements] of lyricElementsByChordPosition) {
    const target = melodyByChordPosition.get(lateEntry.get(chordPosition) ?? chordPosition);
    for (const lyricElement of lyricElements) {
      if (!target || target === lyricElement.closest('note, chord')) continue;
      // Verses stack in @n order, so put it in place rather than on the end
      const lineNumber = Number.parseInt(lyricElement.getAttribute('n'));
      const below = Array.from(target.children).find(child => child.matches('verse')
        && Number.parseInt(child.getAttribute('n')) > lineNumber);
      target.insertBefore(lyricElement, below ?? null);
    }
  }
}

// Which note each chord position's words belong on where the melody rests under a word: the
// voice carrying the tune entered late and is catching up, so pair its notes with the words
// in order until the counts come back level. No corpus score reaches this — theirs is
// answered by the parts template naming the part that holds the words — but filtering to an
// arbitrary part (see the TODO in _updateMei) has no template to rely on.
ChScore.prototype._lateMelodyLyricTargets = function (melodyByChordPosition, melodyRests, lyricElementsByChordPosition) {
  // A stretch longer than this is two phrases read as one, not a voice catching up
  const CH_MAX_LATE_ENTRY_SPAN = 24;
  const lastChordPosition = this._scoreData.numChordPositions - 1;
  const targets = new Map();
  let consumedThrough = -1;

  for (const start of [...melodyRests].filter(cp => lyricElementsByChordPosition.has(cp)).sort((a, b) => a - b)) {
    if (start <= consumedThrough) continue;

    // Walk forward, collecting the words still owed a note and the notes still owed a word,
    // until the two balance — the melody has then said everything the words say
    const owed = [];
    const notes = [];
    const balanced = () => notes.length > 0 && notes.length === owed.length;
    let at = start;
    for (; at <= lastChordPosition && at - start < CH_MAX_LATE_ENTRY_SPAN; at++) {
      if (lyricElementsByChordPosition.has(at)) owed.push(at);
      if (melodyByChordPosition.has(at)) notes.push(at);
      if (balanced()) break;
    }
    if (!balanced()) continue;

    for (let i = 0; i < owed.length; i++) targets.set(owed[i], notes[i]);
    consumedThrough = at;
  }
  return targets;
}

// Clean up and add metadata to MEI document based on rendering options
ChScore.prototype._updateMei = function () {
  this._scoreData.meiParsed = this._scoreData.meiParsedComplete.cloneNode(true);
  // The copies the last rebuild recorded went with it. What the score itself is written in
  // stays -- measures[].subMeasureIds names exactly those -- drawn as the score writes it, not
  // as the last rebuild did: a repeat sign an introduction adds belongs to that rebuild alone.
  const ownSubMeasureIds = new Set(
    this._scoreData.measures.flatMap(measure => measure.subMeasureIds));
  for (const subMeasureId of Object.keys(this._scoreData.subMeasuresById)) {
    if (!ownSubMeasureIds.has(subMeasureId)) delete this._scoreData.subMeasuresById[subMeasureId];
  }
  for (const element of this._scoreData.meiParsedComplete.querySelectorAll('measure')) {
    const subMeasure = this._scoreData.subMeasuresById[element.getAttribute('xml:id')];
    if (subMeasure) subMeasure.rightBarLine = element.getAttribute('right') ?? 'single';
  }

  // Set chord set visibility
  // Add attributes to chord symbols: @ch-superscript
  if (this._scoreData.features.hasChordSets) {
    const chordSet = this._scoreData.chordSetsById[this._currentOptions.showChordSet];
    if (chordSet) {
      if (!chordSet.chordInfoList || chordSet.chordInfoList.length === 0) {
        chordSet.chordInfoList = [];
        for (const [chordPosition, chordInfo] of Object.entries(chordSet.chordPositionRefs)) {
          const note = this._scoreData.meiParsed.querySelector(`note[ch-chord-position="${chordPosition}"]`);
          if (!note) continue;
          const noteInfo = this._scoreData.notesAndRestsById[note.getAttribute('xml:id')];
          const measure = note.closest('measure');
          const subMeasureInfo = this._scoreData.subMeasuresById[measure.getAttribute('xml:id')];
          const noteTstamp = this._qstampToTstamp(
            noteInfo['startQ'], subMeasureInfo['startQ'], subMeasureInfo['timeSignature'][1]);
          chordInfo.subMeasureId = measure.getAttribute('xml:id');
          chordInfo.tstamp = noteTstamp;
          chordInfo.chordPosition = chordPosition;
          chordInfo.textMarkup = this._chordSymbolMarkup(chordInfo);
          chordSet.chordInfoList.push(chordInfo);
        }
      }
      for (const chordInfo of chordSet.chordInfoList) {
        const harm = this._createMeiElement(this._scoreData.meiParsed, 'harm');
        harm.setAttribute('staff', this._scoreData.harmStaffNumber);
        harm.innerHTML = chordInfo.textMarkup ??= this._chordSymbolMarkup(chordInfo);
        harm.setAttribute('tstamp', chordInfo.tstamp);
        harm.setAttribute('ch-chord-position', chordInfo.chordPosition);
        this._scoreData.meiParsed.querySelector(`measure[*|id="${chordInfo.subMeasureId}"]`).append(harm);
        // <harm> elements can be positioned using a note ID (commented line below) or tstamp. tstamp requires more calculation, but it remains stable when notes are hidden (for example, when showing the melody only).
        // harm.setAttribute('startid', '#' + note.getAttribute('xml:id'));
      }
    }
  }

  // Set fingering mark visibility
  if (this._scoreData.features.hasFingeringMarks && !this._currentOptions.showFingeringMarks) {
    for (const fingeringMark of this._scoreData.meiParsed.querySelectorAll('fing')) {
      fingeringMark.remove();
    }
  }

  // Set measure number visibility
  const scoreDef = this._scoreData.meiParsed.querySelector('scoreDef');
  scoreDef.setAttribute('mnum.visible', !!this._currentOptions.showMeasureNumbers);

  // Show melody only
  // Edge cases for testing: "I Am a Child of God" (1989 Children’s Songbook); "The Morning Breaks" (1985 Hymns)
  // A melody carrying no lyrics of its own is handled by _moveMelodyLyricsOntoMelody: its
  // words are engraved on the part above, which is about to be removed.
  // TODO: Allow filtering to any part(s). Challenges: If layer/voice 1 in a staff is removed, the layer that remains may have empty spaces that need to be filled in with notes or rests copied from layer 1. Also, lyrics need to be attached to a part that remains visible.
  // See https://github.com/music-encoding/music-encoding/issues/1709
  if (this._currentOptions.showMelodyOnly && this._scoreData.features.hasMelodyInfo) {
    // Before anything is removed: where a lower voice carries the tune, its words are
    // engraved on the voice above it, and that voice is about to go
    this._moveMelodyLyricsOntoMelody();

    // Another voice's words go with that voice. Most sit on notes the sweep below removes,
    // but a second voice sharing the melody's staff would otherwise keep its lyrics.
    for (const lyricElement of this._scoreData.meiParsed.querySelectorAll('verse[ch-secondary]')) {
      lyricElement.remove();
    }
    // Words engraved above a lower staff (to line up with the staff above's) go below their staff
    for (const lyricElement of this._scoreData.meiParsed.querySelectorAll('verse[place]')) {
      lyricElement.removeAttribute('place');
    }

    const deletedElementIds = [];
    // Remove non-melody notes and rests
    for (const element of this._scoreData.meiParsed.querySelectorAll(`note:not([ch-melody]), rest:not([ch-melody]), mRest`)) {
      deletedElementIds.push(element.getAttribute('xml:id'));
      element.remove();
    }
    // Independent melody lines are already one per staff, so consolidating onto one would
    // lose all but the first
    if (this._scoreData.twoPartMelodyPartIds.length <= 1) {
      // Move melody notes to a single staff and layer (preferring treble clef staff if any melody notes are on one)
      // A men's-choir score has no treble staff to prefer, and an empty :is() throws, so
      // the preference is only expressed when there is one to express
      const trebleStaves = this._scoreData.trebleClefStaffNumbersSelector;
      let melodyStaffNumber = trebleStaves
        ? this._scoreData.meiParsed.querySelector(`staff:is(${trebleStaves}) [ch-melody]`)?.closest('staff')?.getAttribute('n') ?? null
        : null;
      for (const [chordPosition, chordPositionInfo] of this._scoreData.chordPositions.entries()) {
        if (!chordPositionInfo.melodyNote) continue;
        if (!melodyStaffNumber) melodyStaffNumber = chordPositionInfo.melodyNote.staffNumber;
        // Melody element may be a note, rest, or chord — and must be the one carrying the
        // melody, not merely the first at this chord position. Removing the other parts
        // leaves an emptied <chord> shell behind on the staves above until the orphan sweep
        // below, and gathering the words onto that shell would delete them with it.
        const melodyElement = this._scoreData.meiParsed.querySelector(
          `[ch-chord-position="${chordPosition}"]:is(chord:has([ch-melody]), note[ch-melody], rest[ch-melody])`);
        if (!melodyElement) continue;
        const measureElement = melodyElement.closest('measure');
        melodyElement.removeAttribute('stem.dir');
        const lyrics = measureElement.querySelectorAll(`[ch-chord-position="${chordPosition}"]:is(chord, note) verse`);
        for (const lyric of lyrics) melodyElement.appendChild(lyric);
        const layer1 = measureElement.querySelector(`staff[n="${melodyStaffNumber}"] layer[n="1"]`);
        layer1.appendChild(melodyElement.closest('beam') ?? melodyElement);
      }
      for (const element of this._scoreData.meiParsed.querySelectorAll(`layer:not([n="1"]), staff:not([n="${melodyStaffNumber}"])`)) {
        deletedElementIds.push(element.getAttribute('xml:id'));
        element.remove();
      }
    } else {
      // Drop the staves no melody line is written on (the accompaniment)
      const melodyStaffNumbers = new Set(Array.from(
        this._scoreData.meiParsed.querySelectorAll('staff:has([ch-melody])'), staff => staff.getAttribute('n')));
      for (const staff of this._scoreData.meiParsed.querySelectorAll('staff')) {
        if (melodyStaffNumbers.has(staff.getAttribute('n'))) continue;
        deletedElementIds.push(staff.getAttribute('xml:id'));
        staff.remove();
      }
    }
    // Remove orphaned chords and beams
    for (const element of this._scoreData.meiParsed.querySelectorAll('chord, beam')) {
      if (!element.querySelector('note, rest')) {
        deletedElementIds.push(element.getAttribute('xml:id'));
        element.remove();
      }
    }
    // A tempo written on a removed staff (often the accompaniment's) moves to the top staff left
    for (const tempo of this._scoreData.meiParsed.querySelectorAll('measure > tempo[staff]')) {
      const staffNumbers = Array.from(tempo.closest('measure').querySelectorAll(':scope > staff'), staff => staff.getAttribute('n'));
      const keptNumbers = tempo.getAttribute('staff').split(' ').filter(n => staffNumbers.includes(n));
      tempo.setAttribute('staff', keptNumbers.length > 0 ? keptNumbers.join(' ') : staffNumbers[0]);
    }
    // A staff left with nothing in it (a piano introduction, or the other part's solo) gets
    // a whole-measure rest. A measure of nothing else gets a staff anchor (end of _updateMei),
    // so condensing doesn't hide every staff.
    for (const staff of this._scoreData.meiParsed.querySelectorAll('staff')) {
      const layer = staff.querySelector('layer');
      if (!layer || staff.querySelector(CH_SPLITTABLE_EVENTS.join())) continue;
      const mRest = this._createMeiElement(this._scoreData.meiParsed, 'mRest');
      this._setMeiId(mRest, `${layer.getAttribute('xml:id')}-mrest`);
      layer.appendChild(mRest);
    }
    // Clean up spanning elements
    const uniqueSlurs = new Set();
    for (const spanningElement of this._scoreData.meiParsed.querySelectorAll('[startid], [endid]')) {
      const startId = spanningElement.getAttribute('startid')?.substring(1);
      const endId = spanningElement.getAttribute('endid')?.substring(1);
      if ((startId && deletedElementIds.includes(startId)) || (endId && deletedElementIds.includes(endId))) {
        spanningElement.remove();
        continue;
      } else if (spanningElement.matches('slur')) {
        const start_end = `${startId}_${endId}`;
        if (uniqueSlurs.has(start_end)) {
          spanningElement.remove();
          continue;
        }
        uniqueSlurs.add(start_end);
      }
      spanningElement.removeAttribute('curvedir');
    }
  }

  // Identify visible section IDs, chord positions, and staff numbers
  const sectionIdsToKeep = new Set();
  const expandedChordPositionsToKeep = new Set();
  const staffNumbersToKeep = new Set();
  if (this._currentOptions.hideSectionIds && this._currentOptions.hideSectionIds.length > 0) {
    const hiddenSectionIds = new Set(this._currentOptions.hideSectionIds);
    const isHidden = (sectionId) => hiddenSectionIds.has(sectionId);
    for (const sectionInfo of this._scoreData.sections) {
      if (isHidden(sectionInfo.sectionId)) continue;
      sectionIdsToKeep.add(sectionInfo.sectionId);
      // Off the range, not the recorded entry, which falls back to every staff
      for (const chordPositionRange of sectionInfo.chordPositionRanges) {
        for (const staffNumber of chordPositionRange.staffNumbers ?? []) {
          staffNumbersToKeep.add(staffNumber);
        }
      }
    }
    // Read from the recorded sequence: these numbers are matched below against the
    // @ch-expanded-chord-position attributes written from that same sequence.
    for (const [ecp, expandedChordPositionInfo] of this._scoreData.expandedChordPositions.entries()) {
      if (isHidden(expandedChordPositionInfo.sectionId)) continue;
      expandedChordPositionsToKeep.add(ecp);
    }
  }

  // Expand score
  const expansion = this._scoreData.meiParsed.querySelector('expansion[plist]');
  // Only a score with an <expansion> can be expanded past its introduction. Verovio writes one
  // when it imports MusicXML, but an MEI score may not have one; it is then drawn as written.
  const isFullScoreExpanded = this._currentOptions.expandScore === 'full-score' && expansion != null;
  if (this._currentOptions.expandScore) {

    // Expand introduction
    this._scoreData.meiParsed = this._extractPianoIntroduction(this._scoreData.meiParsed);

    // Expand sections, endings, codas, etc.
    // TODO: Look into using Verovio's built-in expansion option (get expanded MEI, then edit to clean up endings, barlines, lyrics, etc.). Potential benefits would be automatic handling for cross-section ties (potentially – need to test), automatic generation of unique IDs, etc. The downside is less control over the output.
    if (isFullScoreExpanded) {
      const sectionIds = expansion.getAttribute('plist').split(' ').map(ref => ref.substring(1));
      const singleLineSectionIds = new Set();
      const isTwoPart = this._scoreData.features.hasTwoPartMelody;

      // Gather section contents
      // TODO: No need to get previous element siblings if this is fixed in Verovio code. Example: "This Is the Christ" (Hymns for Home and Church)
      // https://github.com/rism-digital/verovio/pull/4250
      const parentSection = expansion.parentElement;
      const sectionsById = {};
      const sectionIdCounter = {};
      // Built before the loop below starts detaching sections, which would hide them from it
      const melodyLyricElements = this._melodyLyricElementIndex();
      for (const section of parentSection.querySelectorAll('section, ending')) {
        const sectionId = section.getAttribute('xml:id');

        // Check if section element has multiple simultaneous lyric lines, by the same
        // per-chord-position measure extraction uses (see _hasStackedMelodyLyrics)
        const sectionChordPositions = (section.getAttribute('ch-chord-position') ?? '')
          .trim().split(/\s+/).filter(Boolean).map(cp => Number.parseInt(cp));
        const hasMultipleLyricLines = sectionChordPositions
          .some(cp => this._hasStackedMelodyLyrics(cp, melodyLyricElements));
        if (!hasMultipleLyricLines) singleLineSectionIds.add(sectionId);

        sectionsById[sectionId] = [];
        sectionIdCounter[sectionId] = 0;
        let previousElement = section.previousElementSibling;
        while (previousElement && !previousElement.matches('section, ending, expansion')) {
          sectionsById[sectionId].push(previousElement);
          previousElement = previousElement.previousElementSibling;
        }
        sectionsById[sectionId].push(section);
        for (const element of sectionsById[sectionId]) element.remove();
      }

      // Create new section elements, tagged with which playthrough of the song each is
      let iterationNumber = 0;
      const sectionIdsThisIteration = new Set();
      for (const sectionId of sectionIds) {
        if (iterationNumber === 0 || sectionIdsThisIteration.has(sectionId)) {
          iterationNumber += 1;
          sectionIdsThisIteration.clear();
        }
        sectionIdsThisIteration.add(sectionId);
        sectionIdCounter[sectionId] += 1;
        for (const element of sectionsById[sectionId]) {
          const newElement = element.cloneNode(true);
          const suffix = `-rend${sectionIdCounter[sectionId]}`;
          const copies = Array.from(newElement.querySelectorAll('measure'));
          const sourceIds = copies.map(measure => measure.getAttribute('xml:id'));
          this._suffixIds(newElement, suffix);
          // An exact copy, so each measure stands for the sub-measure it was cloned from
          copies.forEach((measure, index) => this._addRebuiltSubMeasure(measure, sourceIds[index]));
          if (newElement.matches('section, ending')) {
            newElement.setAttribute('ch-iteration', iterationNumber);
          }
          parentSection.append(newElement);
        }
      }

      // Clean up endings
      for (const ending of this._scoreData.meiParsed.querySelectorAll('ending')) {
        const endingSection = this._createMeiElement(this._scoreData.meiParsed, 'section');
        this._setMeiId(endingSection, ending.getAttribute('xml:id'));
        endingSection.setAttribute('ch-chord-position', ending.getAttribute('ch-chord-position'));
        if (ending.hasAttribute('ch-iteration')) {
          endingSection.setAttribute('ch-iteration', ending.getAttribute('ch-iteration'));
        }
        ending.before(endingSection);
        while (ending.firstChild) {
          endingSection.append(ending.firstChild);
        }
        ending.remove();
      }

      // Clean up directions
      for (const dir of this._scoreData.meiParsed.querySelectorAll('repeatMark, coda, segno, dir[type="coda"], dir[type="tocoda"], dir[type="segno"], dir[type="dalsegno"], dir[type="dacapo"], dir[type="fine"]')) {
        dir.remove();
      }

      // Clean up barlines
      for (const measure of this._scoreData.meiParsed.querySelectorAll('section measure:first-of-type')) {
        const leftBarline = measure.getAttribute('left');
        if (leftBarline != 'invis') measure.removeAttribute('left');
      }
      const endSectionMeasures = this._scoreData.meiParsed.querySelectorAll('section measure:last-of-type');
      for (let m = 0; m < endSectionMeasures.length; m++) {
        const measure = endSectionMeasures[m];
        const rightBarline = measure.getAttribute('right');
        if (rightBarline != 'invis') measure.removeAttribute('right');
        // TODO: Use double barline at the beginning of each verse or chorus, but not at the beginning of each section element (for example, in Gethsemane, the following line adds too many double barlines)
//           if (rightBarline != 'invis') measure.setAttribute('right', 'dbl');
        if (m === endSectionMeasures.length - 1) measure.setAttribute('right', 'end');
      }

      // Add expanded chord positions and clean up lyrics
      let currentSectionIndex = -1;
      // The current section's chord positions not yet played: one played again starts the next
      // copy (not read from tags, as an extracted introduction may have no notes left to tag)
      let currentSectionUnplayed = null;
      let currentExpandedChordPositions = null;
      let currentSectionOriginalId = null;
      let currentIteration = 0;
      const sectionElements = this._scoreData.meiParsed.querySelectorAll('section[type="introduction"], section:not([type="introduction"]) > section');

      // For a two-part song, @ch-iteration indicates which part is singing, not the walk's pass number. The walk counts visits per chord position, so a repeat ending whose positions no body range covered reads as pass 1 however many iterations precede it. _gatherSyllables' tail-word handling works around the same mismatch.
      const iterationOf = section => Number.parseInt(section.getAttribute('ch-iteration')) || 0;
      const twoPartMelodyPartIds = this._scoreData.twoPartMelodyPartIds;
      // A chord takes its part from the notes inside it
      const partIdOf = element => element.getAttribute('ch-part-id')
        ?? element.querySelector('note[ch-part-id]')?.getAttribute('ch-part-id');

      // A labelled pickup ("(3.)" in "A Child’s Prayer", 1989 CSB) leads into the verse it
      // names, so it sounds at the end of the iteration before that one, not with its part.
      // Keyed by note rather than verse, and built up front, because the replay prunes verses.
      const pickupIterationByElement = new Map();
      if (isTwoPart) {
        for (const section of sectionElements) {
          for (const [lyricElement, pickupVerse] of this._pickupVerses(section.querySelectorAll('verse'))) {
            const noteOrChord = lyricElement.closest('note, chord');
            if (!noteOrChord) continue;
            pickupIterationByElement.set(noteOrChord, pickupVerse - 1);
            // A chord is rested out as a whole, so it needs the mark its notes carry
            const chord = noteOrChord.parentElement?.closest('chord');
            if (chord) pickupIterationByElement.set(chord, pickupVerse - 1);
          }
        }
      }
      // Whether a part's note is sung in a given iteration: a pickup only in the iteration
      // it leads out of, anything else whenever its own part is singing — and once every
      // part has had its pass, they all sing.
      const soundsInIteration = (element, iteration) => {
        const pickupIteration = pickupIterationByElement.get(element);
        if (pickupIteration != null) return iteration === pickupIteration;
        const singingPartId = twoPartMelodyPartIds[iteration - 1]; // undefined once all have sung
        return !singingPartId || partIdOf(element) === singingPartId;
      };
      // Replay the sequence recorded at parse time rather than walking it again.
      // `ch-expanded-chord-position` indexes into this very array, so writing it while
      // reading it keeps the two in step by construction.
      // Secondary lyrics sit below the melody's row when expanded, one row per line so two
      // voices don't overlap. Ranked per staff across the whole score: tenor and bass sit on
      // different notes, so a rank taken per note would put both on row 2.
      // A line the melody also sings is a per-verse copy of the words ("Were You There?"),
      // and every pass puts it on row 2. A line that is only ever secondary is a voice of its
      // own ("Far, Far Away on Judea's Plains") and earns its own row.
      const melodyLineIds = new Set();
      const melodyStaffNumbers = new Set();
      for (const el of this._scoreData.meiParsed.querySelectorAll('verse[ch-lyric-line-id]:not([ch-secondary])')) {
        melodyLineIds.add(el.getAttribute('ch-lyric-line-id'));
        melodyStaffNumbers.add(el.closest('staff')?.getAttribute('n'));
      }
      const secondaryRowByLineId = new Map();
      const secondaryLinesByStaff = new Map();
      for (const el of this._scoreData.meiParsed.querySelectorAll('verse[ch-lyric-line-id][ch-secondary]')) {
        const lineId = el.getAttribute('ch-lyric-line-id');
        if (melodyLineIds.has(lineId)) continue;
        const staffNumber = el.closest('staff')?.getAttribute('n');
        if (!secondaryLinesByStaff.has(staffNumber)) secondaryLinesByStaff.set(staffNumber, new Set());
        secondaryLinesByStaff.get(staffNumber).add(lineId);
      }
      for (const lineIds of secondaryLinesByStaff.values()) {
        [...lineIds]
          .sort((a, b) => Number.parseInt(a.split('.')[1]) - Number.parseInt(b.split('.')[1]))
          .forEach((lineId, index) => secondaryRowByLineId.set(lineId, 2 + index));
      }

      // Notes to rest out: on a staff the section doesn't use (a descant joining in on a later
      // verse), or of the two-part melody's part that isn't singing (see below)
      const silentSet = new Set();

      for (const [ecpCounter, expandedChordPositionInfo] of this._scoreData.expandedChordPositions.entries()) {
        const chordPosition = expandedChordPositionInfo.chordPositionInfo.chordPosition;
        const sectionInfo = this._scoreData.sectionsById[expandedChordPositionInfo.sectionId];
        const passNumber = expandedChordPositionInfo.passNumber;

        // Move to the next section if needed
        if (!currentSectionUnplayed?.has(chordPosition)) {
          if (currentExpandedChordPositions) {
            sectionElements[currentSectionIndex].setAttribute('ch-expanded-chord-position', currentExpandedChordPositions.join(' '));
          }
          // One element per pass the expansion plays, and a caller's sections can claim more
          // passes than the score has: a two-part song's verses sung together is a section
          // whether or not the engraving repeats anything for it. The last section keeps the
          // rest rather than running off the end and taking the redraw with it.
          if (currentSectionIndex + 1 >= sectionElements.length) break;
          currentSectionIndex++;
          const currentSection = sectionElements[currentSectionIndex];
          currentSectionUnplayed = new Set(currentSection
            .getAttribute('ch-chord-position').trim().split(' ').map(cp => Number.parseInt(cp)));
          currentExpandedChordPositions = [];
          // The extracted introduction section carries no xml:id
          currentSectionOriginalId = currentSection.getAttribute('xml:id')?.split('-rend')[0] ?? null;
          currentIteration = iterationOf(currentSection);
        }
        currentExpandedChordPositions.push(ecpCounter);
        currentSectionUnplayed.delete(chordPosition);
        const elements = sectionElements[currentSectionIndex].querySelectorAll(`[ch-chord-position="${chordPosition}"]`);

        // Add expanded chord positions and remove unneeded lyrics
        const isIntroduction = sectionInfo.type === 'introduction';
        // The per-staff signal needs the two-part guard; the section signal does not
        // (see _hasStackedMelodyLyrics). Same shape as _gatherSyllables.
        const isSingleLine = (isTwoPart ? false
          : expandedChordPositionInfo.chordPositionInfo.isSingleLine)
            || singleLineSectionIds.has(currentSectionOriginalId);
        for (const element of elements) {
          element.setAttribute('ch-expanded-chord-position', ecpCounter);
          // A chord is rested out as a whole, so its own notes aren't handled separately. The
          // introduction's staves were already chosen when it was extracted, and a two-part
          // melody's notes are the iteration's to rest out (below), pickups included.
          if (!isIntroduction && element.matches('note, chord') && !element.parentElement.closest('chord')
            && !(isTwoPart && twoPartMelodyPartIds.includes(partIdOf(element)))
            && !expandedChordPositionInfo.staffNumbers.includes(this._staffNumberOf(element))) {
            silentSet.add(element);
          }
          // An instruction naming a verse ("Optional descant (with verse 3)") goes with that verse only
          if (element.matches('dir[ch-section-id]')
            && !element.getAttribute('ch-section-id').split(' ').includes(sectionInfo.sectionId)) {
            element.remove();
            continue;
          }
          const lyricElements = element.querySelectorAll('verse');
          if (lyricElements.length > 0 && !isIntroduction) {
            // A note belonging to no melody part (an accompaniment staff carrying words)
            // falls through to the ordinary per-pass rule
            const isTwoPartMelodyNote = isTwoPart && twoPartMelodyPartIds.includes(partIdOf(element));
            let keptLyricIndex = -1;
            if (isTwoPartMelodyNote) {
              if (soundsInIteration(element, currentIteration)) keptLyricIndex = 0;
            } else {
              keptLyricIndex = this._lyricElementSoundingAt(lyricElements, passNumber, isSingleLine);
            }
            // Secondary lyrics are another voice's words, so match within their own stack. Echoes
            // on the melody's staff are engraved one per verse, on its row ("Stand by Me"), and
            // only this pass's is kept; a voice on a staff of its own keeps every line ("Far,
            // Far Away on Judea's Plains").
            const secondaryElements = Array.from(lyricElements).filter(el =>
              el.hasAttribute('ch-secondary') && !el.hasAttribute('ch-help-text'));
            const secondarySounding = secondaryElements.length > 1
              && melodyStaffNumbers.has(element.closest('staff')?.getAttribute('n'))
              ? this._lyricElementSoundingAt(secondaryElements, passNumber, false) : -1;
            const keptSecondary = secondaryElements[secondarySounding] ?? null;

            // Help text belongs to the line engraved above it, and shows on the pass that
            // line does ("(fay-lees…)" under verse 1 of "Feliz Cumpleaños")
            let helpTextOwnerIndex = -1;
            for (let i = 0; i < lyricElements.length; i++) {
              const lyricElement = lyricElements[i];
              const isHelpText = lyricElement.hasAttribute('ch-help-text');
              if (!isHelpText) helpTextOwnerIndex = i;
              if (i === keptLyricIndex
                || (isHelpText && keptLyricIndex >= 0 && helpTextOwnerIndex === keptLyricIndex)
                || (!isHelpText && lyricElement.hasAttribute('ch-secondary')
                    && (!keptSecondary || lyricElement === keptSecondary))) {
                // Secondary lyrics never take row 1: a per-verse stack collapses to row 2
                // (only this pass's copy survives), separate voices keep their staff rank
                const isSecondary = !isHelpText && lyricElement.hasAttribute('ch-secondary');
                lyricElement.setAttribute('n', isSecondary
                  ? (secondaryRowByLineId.get(lyricElement.getAttribute('ch-lyric-line-id')) ?? 2)
                  : (i === keptLyricIndex ? 1 : 2));
                lyricElement.setAttribute('ch-section-id', sectionInfo.sectionId);
              } else {
                lyricElement.remove();
              }
            }
          }
        }
      }
      if (sectionElements[currentSectionIndex]) {
        sectionElements[currentSectionIndex].setAttribute('ch-expanded-chord-position', currentExpandedChordPositions.join(' '));
      }

      // The two-part melody's non-singing part, by the same rule as its verses above, but over
      // every clone -- the replay doesn't reach them all.
      if (isTwoPart) {
        for (const section of sectionElements) {
          if (section.getAttribute('type') === 'introduction') continue;
          const iteration = iterationOf(section);
          for (const element of section.querySelectorAll('note, chord')) {
            // A chord is rested out as a whole, so its own notes aren't handled separately
            if (element.matches('note') && element.parentElement.closest('chord')) continue;
            if (!twoPartMelodyPartIds.includes(partIdOf(element))) continue;
            if (!soundsInIteration(element, iteration)) silentSet.add(element);
          }
        }
      }

      // Silence the non-singing part by rewriting it as rests rather than deleting it, so
      // the staff keeps its shape and stays readable: a layer that sings nothing at all in
      // this measure becomes a single <mRest>, and anything narrower becomes a rest of the
      // same duration in place.
      if (silentSet.size > 0) {
        const removedIds = new Set();
        const layers = new Set();
        for (const element of silentSet) {
          layers.add(element.closest('layer'));
          removedIds.add(element.getAttribute('xml:id'));
          for (const note of element.querySelectorAll('note')) removedIds.add(note.getAttribute('xml:id'));
        }

        // A rest standing in for something silenced, carrying over the attributes that say
        // where in the song it is — the same ones the engraving's own rests have
        const restLike = (source, attributes) => {
          const rest = this._createMeiElement(this._scoreData.meiParsed, 'rest');
          for (const attribute of attributes) {
            const value = source.getAttribute(attribute);
            if (value != null) rest.setAttribute(attribute, value);
          }
          return rest;
        };

        for (const layer of layers) {
          const events = this._layerEvents(layer);
          if (events.every(event => silentSet.has(event))) {
            while (layer.firstChild) layer.removeChild(layer.firstChild);
            layer.append(this._createMeiElement(this._scoreData.meiParsed, 'mRest'));
            continue;
          }
          for (const event of events) {
            if (silentSet.has(event)) {
              event.replaceWith(restLike(event,
                ['dur', 'dots', 'ch-chord-position', 'ch-expanded-chord-position']));
            }
          }
        }

        // Collapse rests from beamed or tuplet notes into a single rest. Example: "A Child’s Prayer" (Children’s Songbook)
        for (const layer of layers) {
          for (const container of Array.from(layer.querySelectorAll('beam, tuplet')).reverse()) {
            if (!container.parentNode) continue;
            const events = this._layerEvents(container);
            if (events.length === 0 || !events.every(event => event.matches('rest'))) continue;
            const durations = events.map(event => this._wholeNotesOf(event));
            if (durations.some(duration => duration == null)) continue;
            const attributes = this._restAttributesFor(durations.reduce((sum, d) => sum + d, 0));
            if (!attributes) continue;
            const rest = restLike(events[0], ['ch-chord-position', 'ch-expanded-chord-position']);
            rest.setAttribute('dur', attributes.dur);
            if (attributes.dots) rest.setAttribute('dots', attributes.dots);
            container.replaceWith(rest);
          }
        }

        // Drop beams and spanning elements that pointed at a note that was replaced by a rest
        const touchedMeasures = new Set([...layers].map(layer => layer.closest('measure')));
        for (const measure of touchedMeasures) {
          for (const beam of measure.querySelectorAll('beam')) {
            if (!beam.querySelector('note')) beam.replaceWith(...beam.childNodes);
          }
          for (const spanningElement of measure.querySelectorAll('[startid], [endid], [plist]')) {
            const referenced = ['startid', 'endid', 'plist']
              .flatMap(attribute => (spanningElement.getAttribute(attribute) ?? '').split(/\s+/))
              .filter(token => token.startsWith('#')).map(token => token.substring(1));
            if (referenced.some(id => removedIds.has(id))) spanningElement.remove();
          }
        }
      }

      // A verse the replay never reached keeps its engraved lyric line number, which Verovio
      // renders as a second row of words under the staff. An expanded score shows one
      // verse per staff per iteration, so every surviving melody verse belongs on line 1 —
      // a genuine secondary line and help text, both already renumbered to 2 above, are the
      // only exceptions.
      for (const lyricElement of this._scoreData.meiParsed.querySelectorAll(
        ':is(note[ch-melody], chord:has([ch-melody])) verse:not([ch-secondary]):not([ch-help-text])')) {
        lyricElement.setAttribute('n', 1);
      }

      // The replay has replaced every section the plist names, so it now describes a score
      // that doesn't exist and Verovio warns per unmatched target. meiParsedComplete keeps it.
      expansion.remove();
    }
  }

  // Add expanded chord positions (non-expanded score, or expanded intro only)
  if (!isFullScoreExpanded) {
    const introSectionElement = this._scoreData.meiParsed.querySelector('section[type="introduction"]');
    const chordPositionElements = this._scoreData.meiParsed.querySelectorAll(`[ch-chord-position]`);
    for (const chordPositionElement of chordPositionElements) {
      const sectionElement = chordPositionElement.closest('section');
      // A section's positions only on the staves it uses, as its MIDI is: the vocal staves sit
      // out a piano introduction drawn from the song, and a descant the verses it isn't in
      const staffNumber = this._staffNumberOf(chordPositionElement);
      const usesStaff = ecp => Number.isNaN(staffNumber)
        || (this._scoreData.expandedChordPositions[ecp]?.staffNumbers ?? [staffNumber]).includes(staffNumber);
      const elementExpandedChordPositions = [];
      const chordPositions = chordPositionElement.getAttribute('ch-chord-position').trim().split(' ').map(cp => Number.parseInt(cp));
      for (const chordPosition of chordPositions) {
        const chordPositionInfo = this._scoreData.chordPositions[chordPosition];
        if (!chordPositionInfo) continue;
        for (const [sectionId, expandedChordPositions] of Object.entries(chordPositionInfo.expandedChordPositions)) {
          const sectionType = this._scoreData.sectionsById[sectionId].type;
          if (
            !introSectionElement
            || (sectionType === 'introduction' && sectionElement === introSectionElement)
            || (sectionType !== 'introduction' && sectionElement !== introSectionElement)
          ) {
            elementExpandedChordPositions.push(...expandedChordPositions.filter(usesStaff));
          }
        }
        chordPositionElement.setAttribute('ch-expanded-chord-position', elementExpandedChordPositions.join(' '));
      }
    }
  }

  // Set section lyrics visibility (non-expanded score)
  if (this._currentOptions.hideSectionIds && this._currentOptions.hideSectionIds.length > 0 && !isFullScoreExpanded) {
    // Which lines survive is settled first: a claimed line needs to know whether the line it
    // replaces is still drawn beside it, which the elements after it in document order decide.
    const keptElements = [];
    const drawsReplacedLineAt = new Set();
    for (const element of this._scoreData.meiParsed.querySelectorAll(':is(label, verse)[ch-section-id]')) {
      const sectionIds = element.getAttribute('ch-section-id').split(' ');
      if (!sectionIds.some(sectionId => sectionIdsToKeep.has(sectionId))) {
        element.remove();
        continue;
      }
      const chordPosition = Number.parseInt(element.closest('[ch-chord-position]').getAttribute('ch-chord-position'));
      keptElements.push({ element, chordPosition });
      if (!element.hasAttribute('ch-pass')) drawsReplacedLineAt.add(chordPosition);
    }
    const oldToNewLineNumber = {}
    for (const { element, chordPosition } of keptElements) {
      const lineNumber = element.getAttribute('n');
      if (!Object.hasOwn(oldToNewLineNumber, lineNumber)) {
        oldToNewLineNumber[lineNumber] = Object.keys(oldToNewLineNumber).length + 1;
      }
      // Renumber visible lyric lines (prevents spacing issues, for example if first verse line is n=2 and first chorus line is n=1)
      if (this._scoreData.chordPositions[chordPosition].isSingleLine) {
        // A line an instruction claimed for one pass is sung instead of the line printed over
        // it, not with it. It takes the row below only where that line is still drawn here --
        // left alone otherwise it would sit under an empty row, the shape "Dear to the Heart
        // of the Shepherd" has when only its fourth verse and chorus are shown.
        element.setAttribute('n', element.hasAttribute('ch-pass')
          && drawsReplacedLineAt.has(chordPosition) ? 2 : 1);
      } else if (!element.hasAttribute('ch-chorus')) {
        element.setAttribute('n', oldToNewLineNumber[lineNumber]);
      }
    }
  }

  if (this._currentOptions.hideSectionIds && this._currentOptions.hideSectionIds.length > 0) {
    // An instruction naming a verse has nothing left to say once the section it belongs to is
    // hidden. Removed before the staff rewriting below, which would otherwise move it onto a
    // staff that is staying rather than take it away.
    for (const dir of this._scoreData.meiParsed.querySelectorAll('dir[ch-section-id]')) {
      const sectionIds = dir.getAttribute('ch-section-id').split(' ');
      if (!sectionIds.some(sectionId => sectionIdsToKeep.has(sectionId))) dir.remove();
    }
    // Remove unneeded section elements
    for (const sectionElement of this._scoreData.meiParsed.querySelectorAll('section[ch-expanded-chord-position], ending[ch-expanded-chord-position]')) {
      const sectionElementExpandedChordPositions = new Set(sectionElement.getAttribute('ch-expanded-chord-position').trim().split(' ').map(ecp => Number.parseInt(ecp)));
      if (sectionElementExpandedChordPositions.isDisjointFrom(expandedChordPositionsToKeep)) sectionElement.remove();
    }
    // Remove unneeded staff elements
    if (staffNumbersToKeep.size > 0 && staffNumbersToKeep.size !== this._scoreData.staffNumbers.length) {
      const sortedStaffNumbersToKeep = Array.from(staffNumbersToKeep).sort((a, b) => a - b);
      const referringElementsSelector = '[staff]:not(' + sortedStaffNumbersToKeep.map(sn => `[staff="${sn}"]`).join(',') + ')';
      for (const referringElement of this._scoreData.meiParsed.querySelectorAll(referringElementsSelector)) {
        referringElement.setAttribute('staff', sortedStaffNumbersToKeep[0]);
        // Prevent overlapping text if staff already has text above
        referringElement.setAttribute('vgrp', 4000);
      }
      const stavesSelector = 'staff:not(' + sortedStaffNumbersToKeep.map(sn => `[n="${sn}"]`).join(',') + ')';
      for (const staff of this._scoreData.meiParsed.querySelectorAll(stavesSelector)) staff.remove();
    }
  }

  // With the melody only, the measures opening the score with nothing sung in them (a piano
  // introduction, written or extracted) are left out, along with a section they leave empty
  // (and the expansion's reference to it). A tempo marked there moves to the first measure
  // kept, if it has none of its own.
  const measures = this._currentOptions.showMelodyOnly && this._scoreData.features.hasMelodyInfo
    ? Array.from(this._scoreData.meiParsed.querySelectorAll('measure')) : [];
  const firstSung = measures.findIndex(measure => measure.querySelector('note, chord'));
  if (firstSung > 0) {
    const leadingMeasures = measures.slice(0, firstSung);
    const firstKept = measures[firstSung];
    const tempo = leadingMeasures.map(leading => leading.querySelector(':scope > tempo')).find(Boolean);
    if (tempo && !firstKept.querySelector(':scope > tempo')) {
      tempo.removeAttribute('startid');
      tempo.setAttribute('tstamp', '1');
      if (!firstKept.querySelector(`:scope > staff[n="${tempo.getAttribute('staff')}"]`)) {
        tempo.setAttribute('staff', firstKept.querySelector(':scope > staff').getAttribute('n'));
      }
      firstKept.appendChild(tempo);
    }
    const removedSectionRefs = new Set();
    for (const leading of leadingMeasures) {
      let container = leading.parentElement;
      leading.remove();
      while (container?.matches('section, ending') && !container.querySelector('measure')) {
        const parent = container.parentElement;
        removedSectionRefs.add(`#${container.getAttribute('xml:id')}`);
        container.remove();
        container = parent;
      }
    }
    const expansion = this._scoreData.meiParsed.querySelector('expansion[plist]');
    if (expansion && removedSectionRefs.size > 0) {
      const plist = expansion.getAttribute('plist').split(/\s+/).filter(ref => !removedSectionRefs.has(ref));
      if (plist.length > 0) expansion.setAttribute('plist', plist.join(' '));
      else expansion.remove();
    }
  }

  // An expansion places measures where the score did not -- a verse played again after the
  // song modulated, an introduction drawn from after a change of meter or clef -- so wherever the
  // key, meter or a clef in force is not the one a <measure> is written in, a <scoreDef> puts it back
  const inForce = { timeSignature: [0, 0], keySignatureId: null, clefs: {} };
  const definitions = 'scoreDef, staffDef, keySig, meterSig, clef, measure';
  for (const element of this._scoreData.meiParsed.querySelectorAll(definitions)) {
    if (!element.matches('measure')) {
      this._applyMeiDefinition(element, inForce);
      continue;
    }
    const subMeasure = this._scoreData.subMeasuresById[element.getAttribute('xml:id')];
    if (!subMeasure) continue;
    const [count, unit] = subMeasure.timeSignature;
    const keyChanged = subMeasure.keySignatureId != null
      && subMeasure.keySignatureId !== inForce.keySignatureId;
    const meterChanged = unit
      && (count !== inForce.timeSignature[0] || unit !== inForce.timeSignature[1]);
    // Only on staves still drawn: a staff hidden above has no clef in force
    const changedClefs = Object.entries(subMeasure.clefs ?? {}).filter(([staffNumber, clef]) =>
      inForce.clefs[staffNumber] && JSON.stringify(clef) !== JSON.stringify(inForce.clefs[staffNumber]));
    if (!keyChanged && !meterChanged && !changedClefs.length) continue;
    const scoreDef = this._createMeiElement(this._scoreData.meiParsed, 'scoreDef');
    scoreDef.setAttribute('optimize', 'true');
    if (keyChanged) {
      const key = Object.values(this._keySignatures)
        .find(keys => keys[subMeasure.keySignatureId])[subMeasure.keySignatureId];
      const keySig = this._createMeiElement(this._scoreData.meiParsed, 'keySig');
      keySig.setAttribute('sig', key.meiSig);
      keySig.setAttribute('mode', key.tonality);
      scoreDef.appendChild(keySig);
    }
    if (meterChanged) {
      const meterSig = this._createMeiElement(this._scoreData.meiParsed, 'meterSig');
      meterSig.setAttribute('count', String(count));
      meterSig.setAttribute('unit', String(unit));
      scoreDef.appendChild(meterSig);
    }
    if (changedClefs.length) {
      const staffGrp = this._createMeiElement(this._scoreData.meiParsed, 'staffGrp');
      for (const [staffNumber, clef] of changedClefs) {
        const staffDef = this._createMeiElement(this._scoreData.meiParsed, 'staffDef');
        staffDef.setAttribute('n', staffNumber);
        const clefElement = this._createMeiElement(this._scoreData.meiParsed, 'clef');
        for (const [name, value] of Object.entries(clef)) clefElement.setAttribute(name, value);
        staffDef.appendChild(clefElement);
        staffGrp.appendChild(staffDef);
      }
      scoreDef.appendChild(staffGrp);
    }
    element.parentNode.insertBefore(scoreDef, element);
    for (const definition of scoreDef.querySelectorAll('keySig, meterSig, clef')) this._applyMeiDefinition(definition, inForce);
  }

  // Number the document now it is whole -- the introduction, the passes an expansion made,
  // and the song they are drawn from -- the way the score data counts measures, so @n reads
  // the same however the score is expanded, and settle the barlines between its measures
  this._renumberMeasures(this._scoreData.meiParsed);

  // The records follow the document as drawn: each <measure> with the barline settled above,
  // and none kept for a copy this rebuild made and then dropped, as a hidden section's is
  const drawnSubMeasureIds = new Set();
  for (const element of this._scoreData.meiParsed.querySelectorAll('measure')) {
    const subMeasureId = element.getAttribute('xml:id');
    drawnSubMeasureIds.add(subMeasureId);
    const subMeasure = this._scoreData.subMeasuresById[subMeasureId];
    if (subMeasure) subMeasure.rightBarLine = element.getAttribute('right') ?? 'single';
  }
  for (const subMeasureId of Object.keys(this._scoreData.subMeasuresById)) {
    if (!ownSubMeasureIds.has(subMeasureId) && !drawnSubMeasureIds.has(subMeasureId)) {
      delete this._scoreData.subMeasuresById[subMeasureId];
    }
  }

  // Condensing hides staves holding only rests, so a system of them (a piano introduction, with
  // the melody only) would lose every staff. An invisible note keeps the top staff of such a
  // measure drawn; MIDI and the timemap come from the score as loaded, so it is never heard. It
  // goes in the rest's own layer: in a second one, Verovio would raise the rest out of its way.
  if (this._currentOptions.showMelodyOnly && this._scoreData.features.hasMelodyInfo) {
    for (const measure of this._scoreData.meiParsed.querySelectorAll('measure')) {
      if (!measure.querySelector('mRest') || measure.querySelector('note, rest, chord')) continue;
      const layer = measure.querySelector('staff > layer');
      if (!layer) continue;
      const note = this._createMeiElement(this._scoreData.meiParsed, 'note');
      this._setMeiId(note, `${measure.getAttribute('xml:id')}-staff-anchor`);
      for (const [name, value] of Object.entries({ dur: '4', pname: 'c', oct: '5', visible: 'false' })) note.setAttribute(name, value);
      layer.appendChild(note);
    }
  }

  // Staves no measure has lose their definitions, and a group left empty goes: Verovio draws
  // the line opening a system only when every staff defined is in it
  const meiParsed = this._scoreData.meiParsed;
  const drawnStaffNumbers = new Set(Array.from(meiParsed.querySelectorAll('measure > staff'), staff => staff.getAttribute('n')));
  for (const staffDef of meiParsed.querySelectorAll('scoreDef staffDef')) {
    if (!drawnStaffNumbers.has(staffDef.getAttribute('n'))) staffDef.remove();
  }
  for (const staffGrp of Array.from(meiParsed.querySelectorAll('staffGrp')).reverse()) {
    if (!staffGrp.querySelector('staffDef')) staffGrp.remove();
  }
  // A brace or bracket is drawn left of the staves it groups
  this._scoreData.hasDrawnGroupSymbol = Array.from(meiParsed.querySelector('scoreDef')?.querySelectorAll('staffGrp') ?? [])
    .some(staffGrp => staffGrp.hasAttribute('symbol') || chChild(staffGrp, 'grpSym'));

  // Save changes
  this._scoreData.meiString = (new XMLSerializer()).serializeToString(meiParsed);
  // Margins again, now the score can say whether it has a brace (setOptions can run before it's read)
  const toolkitOptions = this._vrvToolkit.getOptions();
  const margins = this._pageMarginsAtScale(toolkitOptions.scale);
  if (Object.entries(margins).some(([name, value]) => toolkitOptions[name] !== value)) this._vrvToolkit.setOptions(margins);
  this._vrvToolkit.loadData(this._scoreData.meiString);
}

// Create an SVG element
ChScore.prototype._createSvgElement = function (svgParsed, tagName) {
  return svgParsed.createElementNS('http://www.w3.org/2000/svg', tagName);
}

// Create an MEI element
ChScore.prototype._createMeiElement = function (meiParsed, tagName) {
  return meiParsed.createElementNS('http://www.music-encoding.org/ns/mei', tagName);
}

// Give a newly created element its @xml:id, in the XML namespace. setAttribute would hang a
// plain attribute named "xml:id" on it instead, which reads back the same by qualified name
// but is invisible to the `[*|id]` walk and is not an id Verovio honours. An element that
// already carries an @xml:id can be renamed with setAttribute, which keeps the namespace.
ChScore.prototype._setMeiId = function (element, id) {
  element.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:id', id);
}

ChScore.prototype._updateSvg = function (svg) {
  const svgParsed = (new DOMParser()).parseFromString(svg, 'text/xml');
  const definitionScaleElement = svgParsed.querySelector('.definition-scale');
  const systems = svgParsed.querySelectorAll('g.system');
  const noteheadWidth = 230;
  // Remove CSS styles added by Verovio (:not(:last-child) is to make sure the <style> element with @font-face isn't removed)
  svgParsed.querySelector('style:not(:last-child)')?.remove();
  // Related: https://github.com/rism-digital/verovio/issues/4252
  definitionScaleElement.setAttribute('color', 'currentColor');
  definitionScaleElement.setAttribute('fill', 'currentColor');
  definitionScaleElement.setAttribute('stroke', 'currentColor');
  definitionScaleElement.setAttribute('stroke-width', '0');
  definitionScaleElement.setAttribute('font-family', 'Times, serif');

  // Remove unwanted font attribute (for example, on tempo text when mmOutput option is set – when printing)
  for (const textElement of definitionScaleElement.querySelectorAll('text[font-family="Times"]')) {
    textElement.removeAttribute('font-family');
    textElement.removeAttribute('font-weight');
  }

  // Improve appearance of tempo
  const tempoElements = svgParsed.querySelectorAll('.tempo text');
  for (const tempoElement of tempoElements) {
    tempoElement.firstElementChild.setAttribute('dy', '-60');
    const tempoTspans = tempoElement.querySelectorAll('tspan[font-size]');
    let previousTspanFont;
    for (const tempoTspan of tempoTspans) {
      if (tempoTspan.getAttribute('font-family') === 'Leipzig') { // Tempo music note
        tempoTspan.setAttribute('font-size', '500');
        if (previousTspanFont !== 'Leipzig') {
          tempoTspan.setAttribute('dy', '-50');
        }
      } else { // Tempo text
        tempoTspan.setAttribute('font-size', '350');
        if (previousTspanFont === 'Leipzig') {
          tempoTspan.setAttribute('dy', '50');
        }
      }
      previousTspanFont = tempoTspan.getAttribute('font-family');
    }
  }

  // Improve appearance of codas
  for (const toCoda of svgParsed.querySelectorAll('g.tocoda')) toCoda.querySelector('text')?.setAttribute('text-anchor', 'end');

  // Improve appearance of chord symbols
  if (this._scoreData.features.hasChordSets && this._currentOptions.showChordSet) {
    const chordTexts = svgParsed.querySelectorAll('.harm > text');
    for (const chordText of chordTexts) {
      chordText.setAttribute('text-anchor', 'middle');
      for (const tspan of chordText.querySelectorAll('tspan')) {
        if (tspan.hasAttribute('x')) { // Positioning tspan
          tspan.setAttribute('x', Number.parseInt(tspan.getAttribute('x')) + (noteheadWidth / 2));
        } else if (tspan.hasAttribute('data-ch-superscript')) { // Superscript tspan
          tspan.setAttribute('dy', '-50');
          tspan.nextElementSibling?.setAttribute('dy', '50');
          tspan.querySelector('[font-size]').setAttribute('font-size', '300');
        } else if (tspan.getAttribute('font-family') === 'Leipzig') { // SMuFL tspan
          tspan.setAttribute('font-size', '700');
        }
      }
    }
  }

  // Improve appearance of intro brackets
  const introBrackets = Array.from(svgParsed.querySelectorAll('[data-ch-intro-bracket] [font-size]:not([font-size="0px"])'))
  for (const introBracket of introBrackets) {
    introBracket.setAttribute('font-size', '550');
    introBracket.setAttribute('dy', '150');
    if (introBracket.closest('[data-ch-intro-bracket]').getAttribute('data-ch-intro-bracket') === 'start') {
      introBracket.setAttribute('dx', '-180');
    } else {
      introBracket.setAttribute('dx', '100');
    }
    if (this._currentOptions.hideSectionIds && this._currentOptions.hideSectionIds.includes('introduction')) {
      introBracket.setAttribute('opacity', '0');
    }
  }

  // Add data-related attribute to accidentals, noteheads, ties, stems, etc.
  for (const note of svgParsed.querySelectorAll('g.note')) {
    // Single traversal of the note's descendants instead of separate querySelector() calls, for efficiency
    let accid, notehead, dot, stem, flag;
    for (const el of note.querySelectorAll('*')) {
      if (!accid && el.matches('g.accid')) accid = el;
      else if (!notehead && el.matches('g.notehead')) notehead = el;
      else if (!dot && el.matches('.dots ellipse')) dot = el;
      else if (!stem && el.matches('.stem path')) stem = el;
      else if (!flag && el.matches('g.flag')) flag = el;
      if (accid && notehead && dot && stem && flag) break;
    }
    accid?.setAttribute('data-related', note.id);
    notehead?.setAttribute('data-related', note.id);
    dot?.setAttribute('data-related', note.id);
    stem?.setAttribute('data-related', note.id);
    flag?.setAttribute('data-related', note.id);
  }
  for (const spanningElement of svgParsed.querySelectorAll('g.tie')) {
    spanningElement.querySelector('path')?.setAttribute('data-related', spanningElement.dataset.startid.substring(1));
  }
  for (const chord of svgParsed.querySelectorAll('g.chord')) {
    const noteIds = Array.from(chord.querySelectorAll('g.note')).map(note => note.id);
    const dots = chord.querySelectorAll('g.dots ellipse');
    const stem = chord.querySelector('g.stem path');
    const flag = chord.querySelector('g.flag');
    for (let i = 0; i < dots.length; i++) {
      dots[i].setAttribute('data-related', noteIds[i]);
    }
    if (stem) stem.setAttribute('data-related', noteIds.join(' '));
    if (flag) flag.setAttribute('data-related', noteIds.join(' '));
  }

  // Set up background and foreground shape layers
  const pageMarginElement = svgParsed.querySelector('.page-margin');
  const backgroundShapes = this._createSvgElement(svgParsed, 'g');
  backgroundShapes.classList.add('ch-shapes', 'ch-shapes-background');
  pageMarginElement.prepend(backgroundShapes);
  const foregroundShapes = this._createSvgElement(svgParsed, 'g');
  foregroundShapes.classList.add('ch-shapes', 'ch-shapes-foreground');
  pageMarginElement.append(foregroundShapes);

  // Assign class names to layers
  const shapeLayersByClassName = {
    'ch-staff-label': [],
    'ch-measure-label': [],
    'ch-beat-label': [],
    'ch-chord-position-label': [],
    'ch-lyric-line-label': [],
    'ch-system-rect': [],
    'ch-measure-rect': [],
    'ch-staff-rect': [],
    'ch-chord-position-line': [],
    'ch-chord-position-rect': [],
    'ch-note-circle': [],
    'ch-lyric-rect': [],
  }
  for (const className of this._currentOptions.drawBackgroundShapes || []) {
    shapeLayersByClassName[className]?.push(backgroundShapes);
  }
  for (const className of this._currentOptions.drawForegroundShapes || []) {
    shapeLayersByClassName[className]?.push(foregroundShapes);
  }

  // Labels below the system stack in a fixed order, so each one's row and the space the
  // system needs under it depend on which of them are drawn
  const drawnBelowSystemLabels = Object.keys(this._belowSystemLabelHeaders)
    .filter(className => shapeLayersByClassName[className].length > 0);
  const belowSystemLabelY = {};
  drawnBelowSystemLabels.forEach((className, row) => {
    belowSystemLabelY[className] = this._belowSystemLabelFirstRow
      + (row * this._belowSystemLabelRowHeight);
  });
  const belowSystemLabelExtension = drawnBelowSystemLabels.length > 0
    ? belowSystemLabelY[drawnBelowSystemLabels.at(-1)] + this._belowSystemLabelDescender : 0;

  // Draw background and foreground shapes (except lyric rects, which are drawn below)
  const measureXsById = {};
  for (const system of systems) {
    const measures = Array.from(system.querySelectorAll('.measure'));
    if (measures.length === 0) continue;

    // System, measure, and staff positions are determined based on staff lines drawn as SVG paths.
    // Example staff line path: <path d="M0 20 L500 20" stroke-width="13"></path>
    // The "d" attribute says "[M]ove to coordinates [0, 20]; draw [L]ine to coordinates [500, 20]"
    // Each measure has its own staff lines (so we need to look at the lines in the first and last measures)

    let systemX1, systemY1, systemX2, systemY2, lastStaffY2;
    systemX2 = Number.parseInt(measures.at(-1).querySelector('.staff > path').getAttribute('d').split(' ')[2].replace('L', ''));

    const staves = measures[0].querySelectorAll('.staff');
    for (let sf = 0; sf < staves.length; sf++) {
      const staff = staves[sf];
      const staffNumber = Number.parseInt(staff.dataset.n);
      const staffLines = Array.from(staff.querySelectorAll(':scope > path'));
      const staffY1 = Number.parseInt(staffLines[0].getAttribute('d').split(' ')[1]);
      const staffY2 = Number.parseInt(staffLines.at(-1).getAttribute('d').split(' ')[3]);

      if (sf === 0) {
        systemX1 = Number.parseInt(staffLines[0].getAttribute('d').split(' ')[0].replace('M', ''));
        systemY1 = staffY1;
      }
      if (sf === staves.length - 1) {
        systemY2 = staffY2;
        lastStaffY2 = staffY2;
      }

      // Draw staff labels
      const staffLabelClassName = 'ch-staff-label';
      for (const shapeLayer of shapeLayersByClassName[staffLabelClassName]) {
        const staffLabel = this._createSvgElement(svgParsed, 'text');
        staffLabel.setAttribute('x', systemX1 - 300);
        staffLabel.setAttribute('y', staffY1 + ((staffY2 - staffY1) / 2));
        staffLabel.setAttribute('font-size', this._labelFontSize);
        staffLabel.setAttribute('text-anchor', 'end');
        staffLabel.setAttribute('dominant-baseline', 'central');
        staffLabel.setAttribute('class', staffLabelClassName);
        staffLabel.setAttribute('data-related', `${system.id} ${staff.id}`);
        staffLabel.innerHTML = `Staff ${staffNumber}`;
        shapeLayer.appendChild(staffLabel);
      }

      // Draw staff rects
      const staffRectClassName = 'ch-staff-rect';
      const leftExtension = shapeLayersByClassName['ch-chord-position-label'].length > 0 ? 1500 : 0;
      for (const shapeLayer of shapeLayersByClassName[staffRectClassName]) {
        const staffRect = this._createSvgElement(svgParsed, 'rect');
        staffRect.setAttribute('x', systemX1 - leftExtension);
        staffRect.setAttribute('y', staffY1);
        staffRect.setAttribute('width', systemX2 - systemX1 + leftExtension);
        staffRect.setAttribute('height', staffY2 - staffY1);
        staffRect.setAttribute('class', staffRectClassName);
        staffRect.setAttribute('data-related', `${system.id} ${staff.id}`);
        staffRect.setAttribute('data-ch-staff-number', staffNumber);
        shapeLayer.appendChild(staffRect);
      }
    }

    // A single staff (melody only): make sure the system rectangle is tall enough to include the lyrics
    if (staves.length < 2) {
      const systemLyricsBottom = Math.max(0, ...Array.from(system.querySelectorAll('.verse text')).map(lyric => Number.parseInt(lyric.getAttribute('y'))));
      systemY2 = Math.max(systemY2, systemLyricsBottom + 500) ?? 0;
    }

    // Draw system rects
    const systemRectClassName = 'ch-system-rect';
    for (const shapeLayer of shapeLayersByClassName[systemRectClassName]) {
      const systemRect = this._createSvgElement(svgParsed, 'rect');
      systemRect.setAttribute('x', systemX1);
      systemRect.setAttribute('y', systemY1);
      systemRect.setAttribute('width', systemX2 - systemX1);
      systemRect.setAttribute('height', systemY2 - systemY1);
      systemRect.setAttribute('class', systemRectClassName);
      systemRect.setAttribute('data-related', system.id);
      shapeLayer.appendChild(systemRect);
    }

    // Draw label markers ("M:", "B:", "CP:"), one per row of labels below the system. Each
    // carries its row's class so it comes and goes with the row, and they share a right edge.
    // Drawn inside the system, in the blank space under the clef and time signature.
    for (const className of drawnBelowSystemLabels) {
      for (const shapeLayer of shapeLayersByClassName[className]) {
        const labelMarker = this._createSvgElement(svgParsed, 'text');
        labelMarker.setAttribute('x', systemX1 + this._belowSystemLabelHeaderOffset);
        labelMarker.setAttribute('y', systemY2 + belowSystemLabelY[className]);
        labelMarker.setAttribute('font-size', this._labelFontSize);
        if (className === 'ch-measure-label') labelMarker.setAttribute('font-weight', 'bold');
        labelMarker.setAttribute('text-anchor', 'end');
        labelMarker.setAttribute('class', className);
        labelMarker.setAttribute('data-ch-label-marker', '');
        labelMarker.setAttribute('data-related', system.id);
        labelMarker.innerHTML = this._belowSystemLabelHeaders[className];
        shapeLayer.append(labelMarker);
      }
    }

    // Skip systems without measures (sometimes happens when the window is narrow)
    if (measures.length === 0) continue;
    for (const measure of measures) {
      const staffLines = Array.from(measure.querySelectorAll('g.staff > path'));
      const [measureX1, _y1, measureX2, _y2] = staffLines.at(0).getAttribute('d').replace('M', '').replace('L', '').split(' ').map(coord => Number.parseInt(coord));
      measureXsById[measure.id] = [measureX1, measureX2];

      // Draw measure rects
      const measureRectClassName = 'ch-measure-rect';
      for (const shapeLayer of shapeLayersByClassName[measureRectClassName]) {
        const measureRect = this._createSvgElement(svgParsed, 'rect');
        measureRect.setAttribute('x', measureX1);
        measureRect.setAttribute('y', systemY1);
        measureRect.setAttribute('width', measureX2 - measureX1);
        measureRect.setAttribute('height', systemY2 - systemY1);
        measureRect.setAttribute('class', measureRectClassName);
        measureRect.setAttribute('data-related', `${system.id} ${measure.id}`);
        shapeLayer.appendChild(measureRect);
      }

      const chordPositionNoteX1s = {};
      const chordPositionToExpandedChordPositions = {}
      const noteSymbols = measure.querySelectorAll('.note[data-ch-chord-position] .notehead use, .rest[data-ch-chord-position] use');
      for (const noteSymbol of noteSymbols) {
        const note = noteSymbol.closest('.note, .rest');
        const staff = noteSymbol.closest('.staff');
        const chordPosition = Number.parseInt(note.dataset.chChordPosition);
        if (!Object.hasOwn(chordPositionNoteX1s, chordPosition)) {
          chordPositionNoteX1s[chordPosition] = [];
          chordPositionToExpandedChordPositions[chordPosition] = new Set();
        }
        // Every note's, since a staff can sit out a section the others play (a piano introduction)
        for (const ecp of (note.dataset.chExpandedChordPosition ?? '').split(' ').filter(Boolean)) {
          chordPositionToExpandedChordPositions[chordPosition].add(ecp);
        }
        const [noteX1, noteY1] = noteSymbol.getAttribute('transform').split('translate(').at(-1).split(')')[0].split(',').map(coord => Number.parseInt(coord));
        chordPositionNoteX1s[chordPosition].push(noteX1);

        // Draw note circles
        const noteCircleClassName = 'ch-note-circle';
        for (const shapeLayer of shapeLayersByClassName[noteCircleClassName]) {
          if (noteSymbol.parentElement.classList.contains('rest')) continue;
          const noteCircle = this._createSvgElement(svgParsed, 'circle');
          noteCircle.setAttribute('cx', noteX1 + (noteheadWidth / 2));
          noteCircle.setAttribute('cy', noteY1);
          noteCircle.setAttribute('r', 180);
          noteCircle.setAttribute('class', noteCircleClassName);
          noteCircle.setAttribute('data-related', `${system.id} ${measure.id} ${staff.id} ${note.id}`);
          noteCircle.setAttribute('data-ch-chord-position', chordPosition);
          noteCircle.setAttribute('data-ch-expanded-chord-position', note.dataset.chExpandedChordPosition);
          shapeLayer.append(noteCircle);
        }
      }

      const chordPositionNoteX1sEntries = Object.entries(chordPositionNoteX1s);

      // Draw measure labels, over the measure's first chord position so that the three rows
      // below the system line up with each other
      const measureLabelClassName = 'ch-measure-label';
      // An expanded score's copies each have a record, pointing at the measure they copy
      const labelSubMeasure = this._scoreData.subMeasuresById[measure.id];
      // Only where a measure opens: the sub-measures it runs on into are the same measure,
      // and labelling each of them would print one number several times
      if (labelSubMeasure?.subMeasureIndex === 0) {
        const measureInfo = this._scoreData.measures[labelSubMeasure.measureIndex];
        const firstNoteX1s = chordPositionNoteX1sEntries[0]?.[1];
        for (const shapeLayer of shapeLayersByClassName[measureLabelClassName]) {
          const measureLabel = this._createSvgElement(svgParsed, 'text');
          measureLabel.setAttribute('x', firstNoteX1s
            ? Math.min(...firstNoteX1s) + (noteheadWidth / 2) : measureX1);
          measureLabel.setAttribute('y', systemY2 + belowSystemLabelY[measureLabelClassName]);
          measureLabel.setAttribute('font-size', this._labelFontSize);
          measureLabel.setAttribute('font-weight', 'bold');
          measureLabel.setAttribute('text-anchor', 'middle');
          measureLabel.setAttribute('class', measureLabelClassName);
          measureLabel.setAttribute('data-related', `${system.id} ${measure.id}`);
          measureLabel.setAttribute('data-ch-measure-number', measureInfo.measureNumber);
          measureLabel.innerHTML = measureInfo.measureNumber;
          shapeLayer.append(measureLabel);
        }
      }

      let previousCpRect = null;
      for (let i = 0; i < chordPositionNoteX1sEntries.length; i++) {
        const [chordPosition, noteX1s] = chordPositionNoteX1sEntries[i];
        const expandedChordPositions = [...chordPositionToExpandedChordPositions[chordPosition]].join(' ');
        const cpLineX1 = Math.min(...noteX1s);
        const cpLineX = cpLineX1 + (noteheadWidth / 2);
        const cpRectX1 = i === 0 ? measureX1 : cpLineX1 - (noteheadWidth / 2);

        // Draw beat labels
        const beatLabelClassName = 'ch-beat-label';
        const measureBeat = shapeLayersByClassName[beatLabelClassName].length > 0
          ? this._scoreData.chordPositions[chordPosition]?.measureBeat : null;
        const beat = measureBeat ? this._splitMeasureBeat(measureBeat)[1] : null;
        for (const shapeLayer of beat == null
          ? [] : shapeLayersByClassName[beatLabelClassName]) {
          const beatLabel = this._createSvgElement(svgParsed, 'text');
          beatLabel.setAttribute('x', cpLineX);
          beatLabel.setAttribute('y', systemY2 + belowSystemLabelY[beatLabelClassName]);
          beatLabel.setAttribute('font-size', this._labelFontSize);
          beatLabel.setAttribute('text-anchor', 'middle');
          beatLabel.setAttribute('class', beatLabelClassName);
          beatLabel.setAttribute('data-related', `${system.id} ${measure.id}`);
          beatLabel.setAttribute('data-ch-chord-position', chordPosition);
          beatLabel.setAttribute('data-ch-expanded-chord-position', expandedChordPositions);
          beatLabel.setAttribute('data-ch-beat', beat);
          // Named the way a musician says them: "2.5", not "2.5000000001"
          beatLabel.innerHTML = String(Number.parseFloat(beat.toFixed(2)));
          shapeLayer.append(beatLabel);
        }

        // Draw chord position labels
        const cpLabelClassName = 'ch-chord-position-label';
        for (const shapeLayer of shapeLayersByClassName[cpLabelClassName]) {
          const cpLabel = this._createSvgElement(svgParsed, 'text');
          cpLabel.setAttribute('x', cpLineX);
          cpLabel.setAttribute('y', systemY2 + belowSystemLabelY[cpLabelClassName]);
          cpLabel.setAttribute('font-size', this._labelFontSize);
          cpLabel.setAttribute('text-anchor', 'middle');
          cpLabel.setAttribute('class', cpLabelClassName);
          cpLabel.setAttribute('data-related', `${system.id} ${measure.id}`);
          cpLabel.setAttribute('data-ch-chord-position', chordPosition);
          cpLabel.setAttribute('data-ch-expanded-chord-position', expandedChordPositions);
          cpLabel.innerHTML = chordPosition;
          shapeLayer.append(cpLabel);
        }

        // Draw chord position lines
        const cpLineClassName = 'ch-chord-position-line';
        for (const shapeLayer of shapeLayersByClassName[cpLineClassName]) {
          const cpLine = this._createSvgElement(svgParsed, 'line');
          cpLine.setAttribute('x1', cpLineX);
          cpLine.setAttribute('y1', systemY1);
          cpLine.setAttribute('x2', cpLineX);
          cpLine.setAttribute('y2', systemY2);
          cpLine.setAttribute('class', cpLineClassName);
          cpLine.setAttribute('data-related', `${system.id} ${measure.id}`);
          cpLine.setAttribute('data-ch-chord-position', chordPosition);
          cpLine.setAttribute('data-ch-expanded-chord-position', expandedChordPositions);
          shapeLayer.appendChild(cpLine);
        }

        // Draw chord position rects
        const cpRectClassName = 'ch-chord-position-rect';
        for (const shapeLayer of shapeLayersByClassName[cpRectClassName]) {
          const cpRect = this._createSvgElement(svgParsed, 'rect');
          cpRect.setAttribute('x', cpRectX1);
          cpRect.setAttribute('y', systemY1);
          cpRect.setAttribute('width', measureX2 - cpRectX1); // Updated later if not the last chord position in the measure
          cpRect.setAttribute('height', systemY2 - systemY1 + belowSystemLabelExtension);
          cpRect.setAttribute('class', cpRectClassName);
          cpRect.setAttribute('data-related', `${system.id} ${measure.id}`);
          cpRect.setAttribute('data-ch-chord-position', chordPosition);
          cpRect.setAttribute('data-ch-expanded-chord-position', expandedChordPositions);
          shapeLayer.appendChild(cpRect);

          // Update width of previous chord position rect
          if (previousCpRect) previousCpRect.setAttribute('width', cpRectX1 - Number.parseInt(previousCpRect.getAttribute('x')));
          previousCpRect = cpRect;
        }
      }
    }
  }

  // Loop through lyrics by system and staff
  if (this._scoreData.features.hasLyrics) {
    const lyricFontSize = Number.parseInt(svgParsed.querySelector('.verse tspan[font-size]:not([font-size="0px"])')?.getAttribute('font-size'));
    const lyricPadding = lyricFontSize / 8;
    for (const system of systems) {
      const addedLyricLabels = [];
      for (const staffNumber of this._scoreData.staffNumbers) {
        const previouslyricRect = {
          'ch-shapes-background': {},
          'ch-shapes-foreground': {},
        }
        const verseYPositions = [];
        const chorusYPositions = [];
        const staffLyrics = system.querySelectorAll(`.staff[data-n="${staffNumber}"] .label, .staff[data-n="${staffNumber}"] .verse`);
        if (staffLyrics.length === 0) continue;

        for (const lyric of staffLyrics) {
          // Add missing attributes to label (in MEI, the label is inside the verse, but in the SVG, it's a sibling)
          if (lyric.classList.contains('label')) {
            if (lyric.nextElementSibling.dataset.chLyricLineId) lyric.dataset.chLyricLineId = lyric.nextElementSibling.dataset.chLyricLineId;
            if (lyric.nextElementSibling.dataset.chSectionId) lyric.dataset.chSectionId = lyric.nextElementSibling.dataset.chSectionId;
          }
          const isChorus = lyric.hasAttribute('data-ch-chorus');
          const lyricTextElement = lyric.querySelector('text');
          if (!lyric.dataset.chLyricLineId || !lyricTextElement) continue;
          const noteOrChord = lyric.closest('[data-ch-chord-position]');
          const chordPosition = Number.parseInt(noteOrChord.dataset.chChordPosition);
          const expandedChordPositions = Number.parseInt(noteOrChord.dataset.chExpandedChordPosition);
          const staff = noteOrChord.closest('.staff');
          const measure = staff.closest('.measure');
          const measureFirstChordPosition = Number.parseInt(measure.querySelector('[data-ch-chord-position]').dataset.chChordPosition);
          const [measureX1, measureX2] = measureXsById[measure.id];
          let lyricX = Number.parseInt(lyricTextElement.getAttribute('x')) - lyricPadding;
          if (chordPosition === measureFirstChordPosition) lyricX = Math.min(lyricX, measureX1);
          const lyricY = Number.parseInt(lyricTextElement.getAttribute('y'));

          if (!isChorus && !verseYPositions.includes(lyricY)) {
            verseYPositions.push(lyricY);
          } else if (isChorus && !chorusYPositions.includes(lyricY)) {
            chorusYPositions.push(lyricY);
          }

          // Draw lyric line labels
          const lyricLineLabelClassName = 'ch-lyric-line-label';
          if (!addedLyricLabels.includes(lyric.dataset.chLyricLineId)) {
            for (const shapeLayer of shapeLayersByClassName[lyricLineLabelClassName]) {
              const lyricLineLabel = this._createSvgElement(svgParsed, 'text');
              lyricLineLabel.setAttribute('x', measureX1 - 300);
              lyricLineLabel.setAttribute('y', lyricY);
              lyricLineLabel.setAttribute('font-size', 350);
              lyricLineLabel.setAttribute('text-anchor', 'end');
              lyricLineLabel.setAttribute('dominant-baseline', 'text-bottom');
              lyricLineLabel.setAttribute('class', lyricLineLabelClassName);
              lyricLineLabel.setAttribute('data-related', `${system.id} ${staff.id} ${lyric.id}`);
              lyricLineLabel.setAttribute('data-ch-lyric-line-id', `${lyric.dataset.chLyricLineId}`);
              lyricLineLabel.innerHTML = lyric.dataset.chLyricLineId;
              shapeLayer.appendChild(lyricLineLabel);
            }
            addedLyricLabels.push(lyric.dataset.chLyricLineId);
          }

          // Draw lyric rectangles
          const lyricRectClassName = 'ch-lyric-rect';
          for (const shapeLayer of shapeLayersByClassName[lyricRectClassName]) {
            if (lyric.classList.contains('label')) continue;
            const lyricRect = this._createSvgElement(svgParsed, 'rect');
            lyricRect.setAttribute('x', lyricX);
            lyricRect.setAttribute('y', lyricY - lyricFontSize + lyricPadding);
            lyricRect.setAttribute('width', measureX2 - lyricX); // Updated later
            lyricRect.setAttribute('height', lyricFontSize);
            lyricRect.setAttribute('class', lyricRectClassName);
            lyricRect.setAttribute('data-related', `${system.id} ${measure.id} ${staff.id} ${lyric.id}`);
            lyricRect.setAttribute('data-ch-section-id', `${lyric.dataset.chSectionId}`);
            lyricRect.setAttribute('data-ch-lyric-line-id', `${lyric.dataset.chLyricLineId}`);
            lyricRect.setAttribute('data-ch-chord-position', chordPosition);
            lyricRect.setAttribute('data-ch-expanded-chord-position', expandedChordPositions);
            shapeLayer.appendChild(lyricRect);

            // Update width of previous lyric rect
            let lyricIsLeftOfPreviousLyric = false;
            const shapeLayerClass = shapeLayer.classList.contains('ch-shapes-background') ? 'ch-shapes-background' : 'ch-shapes-foreground';
            if (previouslyricRect[shapeLayerClass][lyric.dataset.chLyricLineId]) {
              const previousLyricX = Number.parseInt(previouslyricRect[shapeLayerClass][lyric.dataset.chLyricLineId].getAttribute('x'));
              if (lyricX > previousLyricX) {
                const previousLyricWidth = Number.parseInt(previouslyricRect[shapeLayerClass][lyric.dataset.chLyricLineId].getAttribute('width'));
                const previousLyricNewWidth = Math.min(lyricX - previousLyricX, previousLyricWidth);
                previouslyricRect[shapeLayerClass][lyric.dataset.chLyricLineId].setAttribute('width', previousLyricNewWidth);
              } else {
                lyricIsLeftOfPreviousLyric = true;
              }
            }

            // Handle case where the previously-processed lyric is to the right of the current lyric. This can happen when lyrics are in multiple layers, such as in "It Is Well with My Soul", alto part words "well" and "soul" (layer 1 lyrics come before layer 2 lyrics in the DOM).
            if (lyricIsLeftOfPreviousLyric) {
              const nearbyLyrics = staff.querySelectorAll(`.staff[data-n="${staffNumber}"] .verse[data-ch-lyric-line-id="${lyric.dataset.chLyricLineId}"]`);
              let nextLyricRect;
              for (const nearbyLyric of nearbyLyrics) {
                if (Number.parseInt(nearbyLyric.dataset.chChordPosition) < chordPosition) continue;
                const nearbyLyricRect = shapeLayer.querySelector(`.ch-lyric-rect[data-related~="${nearbyLyric.id}"]`);
                if (nearbyLyricRect) {
                  nextLyricRect = nearbyLyricRect;
                  break;
                }
              }
              let newWidth = lyricFontSize * 2;
              if (nextLyricRect) newWidth = Number.parseInt(nextLyricRect.getAttribute('x')) - lyricX;
              lyricRect.setAttribute('width', newWidth);
            } else {
              previouslyricRect[shapeLayerClass][lyric.dataset.chLyricLineId] = lyricRect;
            }
          }
        }

        // Center chorus and verse lines (works best if the first chorus line is at n=1, otherwise there may be extra space below the lyrics, where the chorus was)
        const numVerses = verseYPositions.length;
        const numChoruses = chorusYPositions.length;
        if (numVerses > 0 && numChoruses > 0 && numVerses !== numChoruses) {
          const lineHeight = numVerses > 1 ? (verseYPositions[1] - verseYPositions[0]) : (chorusYPositions[1] - chorusYPositions[0]);
          const versesTop = verseYPositions[0];
          const versesBottom = verseYPositions.at(-1) + lineHeight;
          const chorusesTop = chorusYPositions[0];
          const chorusesBottom = chorusYPositions.at(-1) + lineHeight;
          if (numVerses > numChoruses) {
            const offset = (versesTop - chorusesTop) + (((versesBottom - versesTop) - (chorusesBottom - chorusesTop)) / 2);
            for (const lyric of system.querySelectorAll(`.staff[data-n="${staffNumber}"] .label[data-ch-chorus], .staff[data-n="${staffNumber}"] .verse[data-ch-chorus]`)) {
              for (const element of Array.from(lyric.querySelectorAll('text, rect'))
                .concat([svgParsed.querySelector(`:is(.ch-shapes) [data-related~="${lyric.id}"]`)])
              ) {
                element?.setAttribute('y', Number.parseInt(element?.getAttribute('y')) + offset);
              }
            }
          } else if (numChoruses > numVerses) {
            const offset = (chorusesTop - versesTop) + (((chorusesBottom - chorusesTop) - (versesBottom - versesTop)) / 2);
            for (const lyric of system.querySelectorAll(`.staff[data-n="${staffNumber}"] .label:not([data-ch-chorus]), .staff[data-n="${staffNumber}"] .verse:not([data-ch-chorus])`)) {
              for (const element of Array.from(lyric.querySelectorAll('text, rect'))
                .concat([svgParsed.querySelector(`:is(.ch-shapes) [data-related~="${lyric.id}"]`)])
              ) {
                element?.setAttribute('y', Number.parseInt(element?.getAttribute('y')) + offset);
              }
            }
          }
        }
      }
    }
  }

  // Set chord set image visibility
  // TODO: Add guitar chord charts: https://github.com/andresmegias/acordia
  if (this._currentOptions.showChordSet && this._currentOptions.showChordSetImages) {
    const currentChordSet = this._scoreData.chordSetsById[this._currentOptions.showChordSet];
    if (currentChordSet && currentChordSet.svgSymbolsUrl) {
      for (const [chordPosition, chordPositionRefInfo] of Object.entries(currentChordSet.chordPositionRefs)) {
        const harmElements = svgParsed.querySelectorAll(`.harm[data-ch-chord-position="${chordPosition}"]`);
        for (const harmElement of harmElements) {
          const measure = harmElement.closest('.measure');
          let chordChartsGroup = measure.querySelector('.ch-chord-set-images');
          if (!chordChartsGroup) {
            chordChartsGroup = this._createSvgElement(svgParsed, 'g');
            chordChartsGroup.classList.add('ch-chord-set-images');
            measure.append(chordChartsGroup);
          }
          if (harmElement && chordPositionRefInfo.svgSymbolId) {
            const imageSize = 1600;
            const harmTspan = harmElement.querySelector('tspan[x]');
            const firstStaffY = Number.parseInt(harmTspan.closest('g.measure').querySelector('g.staff path').getAttribute('d').split(' ')[1]);
            const harmTspanY = Number.parseInt(harmTspan.getAttribute('y'));
            // Position above the first staff, if there's a staff above the chord symbol (for example, on songs with a descant)
            const y = Math.min(firstStaffY, harmTspanY) - (imageSize * 1.25);
            const x = Number.parseInt(harmTspan.getAttribute('x')) - (imageSize / 2);
            chordChartsGroup.insertAdjacentHTML('beforeend', `<use x="${x}" y="${y}" href="${currentChordSet.svgSymbolsUrl}?3#${chordPositionRefInfo.svgSymbolId}" width="${imageSize}" height="${imageSize}" />`);
          }
        }
      }
    }
  }

  return svgParsed;
}

ChScore.prototype._drawScore = function () {
  this._container.dataset.chStatus = 'drawing';
  this._container.innerHTML = '';
  if (this._pages) for (const page of this._pages) this._pageObserver.unobserve(page);

  // Add attributes: @data-ch-width, @data-ch-height
  this._container.dataset.chWidth = this._container.offsetWidth;
  this._container.dataset.chHeight = this._container.offsetHeight;

  // Create pages
  this._pages = [];
  const createPage = () => {
    const page = document.createElement('div');
    const pageNumber = this._pages.length + 1;
    page.setAttribute('data-ch-page', pageNumber);
    page.style.visibility = 'hidden';
    if (this._pages.length === 0) page.classList.add('active');
    this._pageObserver.observe(page);
    this._pages.push(page);
    this._container.append(page);
  }
  createPage();

  // Create inner container
  const addInnerContainer = (name, content) => {
    const innerContainer = document.createElement('div');
    innerContainer.setAttribute(`data-ch-${name}`, '');
    if (name === 'svg') {
      innerContainer.append(document.importNode(content.documentElement, true));
      this._pages.at(-1).insertBefore(innerContainer, lyricsBelowInnerContainer);
    } else {
      innerContainer.append(content);
      this._pages.at(-1).append(innerContainer);
    }
    return innerContainer;
  }

  // Parse header and footer content. Set as innerHTML on an element rather than parsed as
  // a document: that is the fragment-parsing path every DOM implements the same way, where
  // DOMParser('text/html') on a fragment differs -- linkedom makes the fragment's first
  // element the documentElement and leaves <body> empty, so the content never arrives.
  const contentNodes = (html) => {
    if (!html) return [];
    const holder = document.createElement('div');
    holder.innerHTML = html;
    return Array.from(holder.childNodes);
  };
  const headerNodes = contentNodes(this._currentOptions.headerContent);
  const footerNodes = contentNodes(this._currentOptions.footerContent);

  // Add header content
  if (headerNodes.length === 0) headerNodes.push(document.createTextNode(''));
  for (const headerNode of headerNodes) {
    addInnerContainer('header', headerNode);
  }

  // Add lyrics content
  for (const section of this._scoreData.sections) {
    if ((this._currentOptions.hideSectionIds ?? []).includes(section.sectionId) || section.placement !== 'below') {
      continue;
    }
    const lyricParagraph = document.createElement('p');
    lyricParagraph.dataset.chSectionId = section.sectionId;
    const lyricLines = section.lyricsAnnotated.replace(/\||•|_|◠|◡/g, '').trim().split('\n');
    for (let ln = 0; ln < lyricLines.length; ln++) {
      const lyricLineContainer = document.createElement('span');
      const lyricLineBreak = document.createElement('br');
      let lineHtml = '';
      if (section.marker && ln === 0) lineHtml += `<span class="label">${section.marker}. </span>`;
      lineHtml += lyricLines[ln];
      lyricLineContainer.innerHTML = lineHtml;
      lyricParagraph.append(lyricLineContainer);
      lyricParagraph.append(lyricLineBreak);
    }
    addInnerContainer('lyrics-below', lyricParagraph);
  }
  let lyricsBelowInnerContainer = this._pages.at(-1).querySelector('[data-ch-lyrics-below]');
  if (!lyricsBelowInnerContainer) {
    lyricsBelowInnerContainer = addInnerContainer('lyrics-below', document.createTextNode(''));
  }

  // Add footer content
  if (footerNodes.length === 0) footerNodes.push(document.createTextNode(''));
  for (const footerNode of footerNodes) {
    addInnerContainer('footer', footerNode);
  }

  // If scale option is an array (min and max values), attempt to find an optimal scale that fits on a single page, without getting too small
  if (Array.isArray(this._currentOptions.scale) && this._currentOptions.layout !== 'print') {
    const getPageCountAtScale = (scale) => {
      this._container.dataset.chScale = Number.parseInt(scale);
      this._container.style.setProperty('--ch-scale', Number.parseInt(scale));
      const availableHeight = Math.max(this._container.offsetHeight - this._pages[0].scrollHeight, 100);
      this._vrvToolkit.setOptions({ scale: scale, pageHeight: availableHeight, ...this._pageMarginsAtScale(scale) });
      this._vrvToolkit.redoLayout();
      return this._vrvToolkit.getPageCount();
    };
    // Binary search for optimal scale
    let [minScale, maxScale] = this._currentOptions.scale;
    while (minScale < maxScale) {
      const mid = Math.ceil((minScale + maxScale) / 2);
      const numPages = getPageCountAtScale(mid);
      if (numPages === 1) {
        minScale = mid;
      } else {
        maxScale = mid - 1;
      }
    }
    // Set final scale
    getPageCountAtScale(minScale);
  }

  // Render SVG
  const numPages = this._vrvToolkit.getPageCount();
  for (let p = 1; p <= numPages; p++) {
    const svgParsed = this._updateSvg(this._vrvToolkit.renderToSVG(p));
    addInnerContainer('svg', svgParsed);
  }

  // If the score container has a fixed height that's not tall enough for the rendered score, add bottom margin to increase the available space. Setting container height directly is avoided, because that could trigger a redraw.
  if (this._container.offsetHeight < this._container.scrollHeight && !['paginated', 'print'].includes(this._currentOptions.layout)) {
    this._container.style.marginBottom = `${this._container.scrollHeight - this._container.offsetHeight}px`;
  } else {
    this._container.style.marginBottom = '';
  }

  // Paginated layout: sort inner containers into pages
  if (this._currentOptions.layout === 'paginated' && this._pages[0].scrollHeight > this._container.offsetHeight) {
    const pageHeight = this._container.offsetHeight;
    let pageTop = this._pages[0].getBoundingClientRect().top;
    for (const innerContainer of this._pages[0].children) {
      const innerContainerRect = innerContainer.getBoundingClientRect();
      if (innerContainerRect.bottom - pageTop > pageHeight && innerContainerRect.top !== pageTop) {
        createPage();
        pageTop = innerContainerRect.top;
      }
      innerContainer.pageIndex = this._pages.length - 1;
    }
    for (const innerContainer of Array.from(this._pages[0].children)) {
      if (innerContainer.pageIndex !== 0) this._pages[innerContainer.pageIndex].append(innerContainer);
    }
  }

  // Remove temporary styles
  for (const page of this._pages) {
    page.style.visibility = '';
  }

  this._container.dataset.chStatus = 'ready';
  if (this._currentOptions.customEvents.includes('ch:scoredraw')) {
    this._container.dispatchEvent(new CustomEvent('ch:scoredraw', { detail: {
      pageState: this.getPageState(),
      width: this._container.offsetWidth,
      height: this._container.offsetHeight,
      scale: this._currentOptions.scale,
    } }));
  }
}

// How long an event sounds, in tstamps -- units of the meter's denominator, so a full measure
// is `count` of them whatever the meter: in 4/4 a tstamp is a quarter note, in 3/2 a half note.
ChScore.prototype._meiDurationTstamps = function (element, tstampUnit = 4) {
  // A grace note is written with a @dur but takes no time: it borrows from the note it leads to
  if (element.hasAttribute('grace')) return 0;
  const dur = Number.parseFloat(element.getAttribute('dur') || '4');
  const dots = Number.parseInt(element.getAttribute('dots') || '0');
  let durTstamps = tstampUnit / dur;
  for (let dot = 0; dot < dots; dot++) durTstamps += durTstamps / 2;
  return durTstamps * this._meiTupletRatio(element);
}

// How much of its written length an event inside a tuplet sounds for: a triplet fits three
// eighths into the time of two, so each sounds for 2/3 of one. Nested tuplets multiply.
ChScore.prototype._meiTupletRatio = function (element) {
  let ratio = 1;
  for (let ancestor = element.parentElement;
    ancestor && !ancestor.matches('layer'); ancestor = ancestor.parentElement) {
    if (!ancestor.matches('tuplet')) continue;
    const num = Number.parseInt(ancestor.getAttribute('num'));
    const numbase = Number.parseInt(ancestor.getAttribute('numbase'));
    if (num && numbase) ratio *= numbase / num;
  }
  return ratio;
}

// The inverse: a length in tstamps as MEI writes one, @dur with @dots. A length no single
// note can spell comes back as the nearest one that can.
ChScore.prototype._meiDurationFor = function (tstamps, tstampUnit = 4) {
  const validDurs = [1, 2, 4, 8, 16, 32, 64];
  for (const validDur of validDurs) {
    const plainDur = tstampUnit / validDur;
    if (Math.abs((tstamps / 1.5) - plainDur) < 0.01) return { dur: validDur, dots: 1 };
    if (Math.abs((tstamps / 1.75) - plainDur) < 0.01) return { dur: validDur, dots: 2 };
  }
  const meiDur = tstampUnit / tstamps;
  let nearest = validDurs[0];
  for (const validDur of validDurs) {
    if (Math.abs(meiDur - validDur) < Math.abs(meiDur - nearest)) nearest = validDur;
  }
  return { dur: nearest, dots: 0 };
}

// This function created with help from AI (Claude)
ChScore.prototype._extractPianoIntroduction = function (meiParsed) {
  const MUSICAL_ELEMENTS = ['note', 'rest', 'chord', 'space'];
  const SUB_MEASURE_ATTRS = ['clef', 'keySig', 'meterSig', 'staffDef'];
  const NOTATION_ELEMENTS = ['tie', 'slur', 'dir', 'harm', 'dynam', 'tempo', 'pedal'];

  const updateElementIds = (elem, idMap) => {
    const elements = elem.matches('chord') ? elem.querySelectorAll('note') : [elem];

    for (const el of elements) {
      const oldId = el.getAttribute('xml:id');
      if (oldId) {
        const newId = `${oldId}-intro`;
        idMap[oldId] = newId;
        el.setAttribute('xml:id', newId);
      }
    }
  };

  const updateElementAndChildIds = (elem, idMap) => {
    if (elem.hasAttribute('xml:id')) {
      const oldId = elem.getAttribute('xml:id');
      const newId = `${oldId}-intro`;
      idMap[oldId] = newId;
      elem.setAttribute('xml:id', newId);
    }

    for (const child of elem.children) {
      updateElementAndChildIds(child, idMap);
    }
  };

  // The meter a sub-measure is written in, as [count, unit], from its record -- which follows a
  // change written anywhere before it, not only one inside it -- and 4/4 where the score names
  // none. The unit is also the tstamp unit: a quarter note in 4/4, a half note in 3/2.
  const getMeter = (measure) => {
    const timeSignature =
      this._scoreData.subMeasuresById[measure.getAttribute('xml:id')]?.timeSignature;
    return timeSignature?.[1] ? timeSignature : [4, 4];
  };

  const clipElement = (elem, currentTstamp, elemEnd, startTstamp, endTstamp, idMap, tstampUnit) => {
    const newElem = elem.cloneNode(true);

    // Fully inside the range needs no clipping; a partial overlap is shortened to what of it
    // falls inside
    if (!(currentTstamp >= startTstamp && elemEnd <= endTstamp)) {
      let newDur;
      if (currentTstamp < startTstamp) {
        newDur = Math.min(elemEnd, endTstamp) - startTstamp;
      } else {
        newDur = endTstamp - currentTstamp;
      }

      // Written back as the tuplet writes it: the clipped length is what it sounds for
      const result = this._meiDurationFor(newDur / this._meiTupletRatio(elem), tstampUnit);
      newElem.setAttribute('dur', String(result.dur));
      if (result.dots > 0) {
        newElem.setAttribute('dots', String(result.dots));
      } else {
        newElem.removeAttribute('dots');
      }
    }
    updateElementIds(newElem, idMap);

    return newElem;
  };

  const copyLayerRange = (layer, startTstamp, endTstamp, idMap, tstampUnit) => {
    const newLayer = this._createMeiElement(meiParsed, 'layer');
    newLayer.setAttribute('n', layer.getAttribute('n') || '1');

    let tstamp = 1;
    let hasContent = false;
    startTstamp = startTstamp ?? 1;
    endTstamp = endTstamp ?? Infinity;

    const processContainer = (container, currentTstamp) => {
      let containerTstamp = currentTstamp;
      const children = [];

      for (const child of container.children) {
        if (child.matches('beam, tuplet')) {
          const result = processContainer(child, containerTstamp);
          if (result.element) {
            children.push(result.element);
          }
          containerTstamp = result.endTstamp;
        } else if (MUSICAL_ELEMENTS.includes(child.tagName)) {
          const durTstamps = this._meiDurationTstamps(child, tstampUnit);
          const elemEnd = containerTstamp + durTstamps;
          const [from, to] = [chRoundTstamp(containerTstamp), chRoundTstamp(elemEnd)];

          if (from < endTstamp && to > startTstamp) {
            children.push(clipElement(child, from, to, startTstamp, endTstamp, idMap, tstampUnit));
          }

          containerTstamp = elemEnd;
        }
      }

      let newContainer = null;
      if (children.length > 0) {
        newContainer = this._createMeiElement(meiParsed, container.tagName);
        if (container.hasAttribute('xml:id')) {
          const oldId = container.getAttribute('xml:id');
          const newId = `${oldId}-intro`;
          idMap[oldId] = newId;
          this._setMeiId(newContainer, newId);
        }

        if (container.matches('tuplet')) {
          const tupletAttrs = ['num', 'numbase', 'bracket.visible', 'num.visible', 'num.place', 'bracket.place'];
          tupletAttrs.forEach(attr => {
            if (container.hasAttribute(attr)) {
              newContainer.setAttribute(attr, container.getAttribute(attr));
            }
          });
        }

        children.forEach(child => newContainer.appendChild(child));
      }

      return { element: newContainer, endTstamp: containerTstamp };
    };

    const processElement = (elem, currentTstamp) => {
      if (elem.matches('beam, tuplet')) {
        const result = processContainer(elem, currentTstamp);
        if (result.element) {
          newLayer.appendChild(result.element);
          hasContent = true;
        }
        return result.endTstamp - currentTstamp;
      }

      if (!MUSICAL_ELEMENTS.includes(elem.tagName)) {
        const at = chRoundTstamp(currentTstamp);
        if (startTstamp <= at && at < endTstamp) {
          newLayer.appendChild(elem.cloneNode(true));
          hasContent = true;
        }
        return 0;
      }

      const durTstamps = this._meiDurationTstamps(elem, tstampUnit);
      const elemEnd = currentTstamp + durTstamps;
      const [from, to] = [chRoundTstamp(currentTstamp), chRoundTstamp(elemEnd)];

      if (from < endTstamp && to > startTstamp) {
        newLayer.appendChild(
          clipElement(elem, from, to, startTstamp, endTstamp, idMap, tstampUnit));
        hasContent = true;
      }

      return durTstamps;
    };

    for (const elem of layer.children) {
      const duration = processElement(elem, tstamp);
      tstamp += duration;
    }

    return hasContent ? newLayer : null;
  };

  const updateIdReferences = (elem, idMap) => {
    for (const attr of ['startid', 'endid', 'plist']) {
      if (!elem.hasAttribute(attr)) continue;

      const value = elem.getAttribute(attr);
      const ids = value.split(/\s+/);
      const updated = ids.map(id => {
        if (id.startsWith('#')) {
          const oldId = id.substring(1);
          return oldId in idMap ? `#${idMap[oldId]}` : id;
        }
        return id;
      });
      elem.setAttribute(attr, updated.join(' '));
    }
  };

  // How long a sub-measure is as written, in tstamps: the longest any staff runs, since a rest
  // says nothing, and a whole-measure rest fills the meter. Only for sub-measures as written: a
  // clipped copy keeps its resting staff's mRest.
  const getSubMeasureDuration = (measure) => {
    const [count, tstampUnit] = getMeter(measure);
    const tstampsIn = (container) => {
      let tstamps = 0;
      for (const element of container.children) {
        if (MUSICAL_ELEMENTS.includes(element.tagName)) {
          tstamps += this._meiDurationTstamps(element, tstampUnit);
        } else if (element.matches('beam, tuplet')) {
          tstamps += tstampsIn(element);
        }
      }
      return tstamps;
    };
    let longestTstamps = 0;
    for (const staff of measure.querySelectorAll('staff')) {
      const layer = staff.querySelector('layer');
      if (!layer) continue;
      if (layer.querySelector(':scope > mRest, :scope > mSpace')) return count;
      longestTstamps = Math.max(longestTstamps, chRoundTstamp(tstampsIn(layer)));
    }
    return longestTstamps;
  };

  const usedCopyIds = new Set();

  // `start` and `end` are [subMeasureId, tstamp] pairs. By id rather than by @n, which names the
  // measure and so cannot tell one sub-measure of it from another.
  const extractRange = (measures, [startId, startTstamp], [endId, endTstamp], idMap) => {
    const indexOf = (id, fallback) => {
      const index = measures.findIndex(measure => measure.getAttribute('xml:id') === id);
      return index < 0 ? fallback : index;
    };
    let startIdx = indexOf(startId, 0);
    let endIdx = indexOf(endId, measures.length - 1);
    // A range opening at a sub-measure's closing barline starts with the next one, and one
    // closing on a sub-measure's first beat ends with the one before: no empty copy of either
    if (startIdx < endIdx && startTstamp > getSubMeasureDuration(measures[startIdx])) {
      startIdx++;
      startTstamp = null;
    }
    if (endIdx > startIdx && endTstamp != null && endTstamp <= 1) {
      endIdx--;
      endTstamp = null;
    }
    const selected = measures.slice(startIdx, endIdx + 1);

    return selected.map((measure, i) => {
      const newM = this._createMeiElement(meiParsed, 'measure');
      newM.setAttribute('n', measure.getAttribute('n'));
      // Its own id, so it has a record of its own (see _addRebuiltSubMeasure). Two ranges can
      // copy the same sub-measure -- one ending part-way through it, the next picking it up.
      let copyId = `${measure.getAttribute('xml:id')}-intro`;
      for (let copy = 2; usedCopyIds.has(copyId); copy++) {
        copyId = `${measure.getAttribute('xml:id')}-intro${copy}`;
      }
      usedCopyIds.add(copyId);
      this._setMeiId(newM, copyId);

      const mStart = i === 0 ? startTstamp : null;
      const mEnd = i === selected.length - 1 ? endTstamp : null;

      // Get tstamp unit for this sub-measure
      const tstampUnit = getMeter(measure)[1];

      // Copy measure attributes (first measure only)
      if (i === 0) {
        for (const child of measure.children) {
          if (SUB_MEASURE_ATTRS.includes(child.tagName)) {
            newM.appendChild(child.cloneNode(true));
          }
        }
      }

      // Group and copy layers by staff
      const staffs = {};
      for (const staff of measure.querySelectorAll('staff')) {
        const staffN = staff.getAttribute('n') || '1';
        staffs[staffN] = staffs[staffN] || [];
        for (const layer of staff.querySelectorAll('layer')) {
          const copiedLayer = copyLayerRange(layer, mStart, mEnd, idMap, tstampUnit);
          if (copiedLayer) {
            staffs[staffN].push(copiedLayer);
          }
        }
      }

      // Create staff elements
      for (const [staffN, layers] of Object.entries(staffs)) {
        const newStaff = this._createMeiElement(meiParsed, 'staff');
        newStaff.setAttribute('n', staffN);
        layers.forEach(layer => newStaff.appendChild(layer));
        newM.appendChild(newStaff);
      }

      // Copy notation elements with updated ID references
      for (const elem of measure.children) {
        if (NOTATION_ELEMENTS.includes(elem.tagName)) {
          const newElem = elem.cloneNode(true);
          updateElementAndChildIds(newElem, idMap);
          updateIdReferences(newElem, idMap);
          newM.appendChild(newElem);
        }
      }

      // Partial sub-measures: the range clipped this one if it opens after the first beat or
      // closes on or before the last, and one already short in the score stays short
      if (measure.getAttribute('metcon') === 'false'
        || (mStart != null && mStart > 1)
        || (mEnd != null && mEnd <= getMeter(measure)[0])) {
        newM.setAttribute('metcon', 'false');
      }
      // The range clips the sub-measures at its edges, so the copy's own span is worked out
      // here, in the score's time, rather than measured off the notation again later
      let span = null;
      if (mStart != null || mEnd != null) {
        const quartersPerTstamp = 4 / tstampUnit;
        const fromTstamp = mStart ?? 1;
        const toTstamp = Math.min(mEnd ?? Infinity, getSubMeasureDuration(measure) + 1);
        span = { durationQ: (toTstamp - fromTstamp) * quartersPerTstamp };
        const sourceStartQ =
          this._scoreData.subMeasuresById[measure.getAttribute('xml:id')]?.startQ;
        if (sourceStartQ != null) {
          span.startQ = this._tstampToQstamp(fromTstamp, sourceStartQ, Infinity, tstampUnit);
          span.endQ = span.startQ + span.durationQ;
          const qstamps = this._chordPositionQstamps();
          const first = this._bisectLeft(qstamps, span.startQ);
          span.firstChordPosition = qstamps[first] < span.endQ ? first : null;
        }
      }
      this._addRebuiltSubMeasure(newM, measure.getAttribute('xml:id'), span);

      return newM;
    });
  };

  // The brackets say which sub-measures to copy and which chord positions they stand for.
  // Read from the brackets rather than from _scoreData.sections -- built from these same
  // brackets -- so the section's chord positions cannot drift from the measures extracted.
  const introSubMeasureRanges = [];
  const introChordPositions = [];
  for (const introBracket of this._getIntroBrackets(meiParsed)) {
    introSubMeasureRanges.push([
      [introBracket.start.subMeasureId, introBracket.start.tstamp],
      [introBracket.end.subMeasureId, introBracket.end.tstamp],
    ]);
    for (let cp = introBracket.start.chordPosition; cp < introBracket.end.chordPosition; cp++) {
      introChordPositions.push(cp);
    }
  }
  for (const element of meiParsed.querySelectorAll('[ch-intro-bracket]')) element.remove();

  if (meiParsed.querySelector('section[type="introduction"]') || introSubMeasureRanges.length === 0) return meiParsed;

  // Add repeat barlines
  const originalSubMeasures = Array.from(meiParsed.querySelectorAll('measure'));
  const verseNumbers = this._getInlineVerseNumbers(this._scoreData.meiParsed);
  if (!this._scoreData.features.hasRepeatOrJump && verseNumbers.length > 1) {
    originalSubMeasures[0].setAttribute('left', 'rptstart');
    originalSubMeasures.at(-1).setAttribute('right', 'rptend');
  }

  const introSection = this._createMeiElement(meiParsed, 'section');
  introSection.setAttribute('type', 'introduction');
  introSection.setAttribute('ch-chord-position', introChordPositions.join(' '));

  const idMap = {};

  // Extract and add all ranges to the section
  const allExtractedSubMeasures = [];
  for (const [start, end] of introSubMeasureRanges) {
    allExtractedSubMeasures.push(extractRange(originalSubMeasures, start, end, idMap));
  }

  // Add sub-measures. Where one range ends part-way through a measure and the next picks it
  // up, the barline between them is hidden. Numbering waits until the document is whole.
  for (const [rangeIndex, measures] of allExtractedSubMeasures.entries()) {
    const lastSubMeasure = measures.at(-1);
    const nextRangeSubMeasure = allExtractedSubMeasures[rangeIndex + 1]?.[0];
    if (lastSubMeasure?.getAttribute('metcon') === 'false'
      && nextRangeSubMeasure?.getAttribute('metcon') === 'false') {
      lastSubMeasure.setAttribute('right', 'invis');
    }
    for (const measure of measures) introSection.appendChild(measure);
  }

  // Insert section after scoreDef
  const score = meiParsed.querySelector('score');
  const scoreDef = score.querySelector('scoreDef');
  if (scoreDef) scoreDef.parentNode.insertBefore(introSection, scoreDef.nextSibling);

  // Clean up unneeded elements in the introduction
  introSection.querySelectorAll('verse, dir, tempo').forEach(v => v.remove());

  // Every staff of the song in every measure, in order: one the introduction doesn't play (or a
  // clipped copy lost) rests, so condensing hides it and the system's line and brace are still
  // drawn, which a missing staff loses. With the melody only, its own (accompaniment) staves are
  // already gone, so it's all rests.
  const introSectionInfo = this._scoreData.sections[0].type === 'introduction' ? this._scoreData.sections[0] : null;
  const introStaffNumbers = introSectionInfo?.chordPositionRanges?.[0]?.staffNumbers ?? [];
  const songStaffNumbers = [...new Set(Array.from(meiParsed.querySelectorAll('measure > staff'), staff => Number(staff.getAttribute('n'))))]
    .sort((a, b) => a - b);
  for (const measure of introSection.querySelectorAll('measure')) {
    const controlEvent = Array.from(measure.children).find(child => NOTATION_ELEMENTS.includes(child.tagName)) ?? null;
    for (const staffNumber of songStaffNumbers) {
      let staff = measure.querySelector(`:scope > staff[n="${staffNumber}"]`);
      if (!staff || (introStaffNumbers.length > 0 && !introStaffNumbers.includes(staffNumber))) {
        staff?.remove();
        staff = this._createMeiElement(meiParsed, 'staff');
        staff.setAttribute('n', String(staffNumber));
        const layer = this._createMeiElement(meiParsed, 'layer');
        layer.setAttribute('n', '1');
        layer.appendChild(this._createMeiElement(meiParsed, 'mRest'));
        staff.appendChild(layer);
      }
      measure.insertBefore(staff, controlEvent);
    }
  }

  // Get all note and chord IDs that exist in the intro section
  const introNoteIds = new Set();
  introSection.querySelectorAll('note[*|id], chord[*|id]').forEach(elem => {
    introNoteIds.add(elem.getAttribute('xml:id'));
  });

  // Remove slurs and ties that reference notes outside the intro section
  introSection.querySelectorAll('slur, tie').forEach(elem => {
    const startId = elem.getAttribute('startid')?.replace(/^#/, '');
    const endId = elem.getAttribute('endid')?.replace(/^#/, '');

    const hasStart = !startId || introNoteIds.has(startId);
    const hasEnd = !endId || introNoteIds.has(endId);

    // Remove if either endpoint is missing
    if (!hasStart || !hasEnd) {
      elem.remove();
    }
  });

  // Move tempo to beginning of intro and handle barlines
  const newSectionSubMeasures = Array.from(introSection.querySelectorAll('measure'));
  const tempo = originalSubMeasures[0]?.querySelector('tempo');
  if (tempo) {
    newSectionSubMeasures[0]?.append(tempo);
  }


  return meiParsed;
}


// Load dependencies
ChScore.prototype._chLoadDependencies = async function () {
  async function verovioInitialized() {
    try {
      let tk = new verovio.toolkit();
      tk = null;
    } catch {
      await new Promise(resolve => setTimeout(resolve, 5));
      return verovioInitialized();
    }
  }
  await Promise.all([
    // TODO: Switch back to official Magenta.js build when a new version is available that fixes clicks in Church Organ soundfont
    // https://github.com/magenta/magenta-js/issues/684
    // import('https://cdn.jsdelivr.net/npm/@magenta/music@1.23.1/es6/core.min.js'),
    import('https://cdn.jsdelivr.net/gh/samuelbradshaw/magenta-js@master/music/es6/core.js'),
    // Kept to the version sheet-music-parser parses with, so chord positions match its timestamps
    import('https://cdn.jsdelivr.net/npm/verovio@6.4.1/dist/verovio-toolkit-wasm.min.js'),
    verovioInitialized(),
  ]);
  return true;
}
ChScore.prototype._chDependenciesLoaded = ChScore.prototype._chLoadDependencies()

// Check browser type
ChScore.prototype._supportsCssStylesheetApi = CSSStyleSheet?.prototype?.replaceSync;

// Default score data
ChScore.prototype._defaultInputData = {
  format: 'abc',
  scoreContent: `X:1
    T:Westminster Chimes
    L:1/4
    M:3/4
    K:C
    e c d | G3 | G d e | c3 |]`,
}

// Default Verovio options
// See https://book.verovio.org/toolkit-reference/toolkit-options.html
// Some of these defaults are adjusted in setOptions()
ChScore.prototype._defaultVerovioOptions = {
  header: 'none', footer: 'none', // Hide header and footer
  pageMarginTop: 0, pageMarginBottom: 0, // Minimal top and bottom margins
  pageMarginLeft: 4, pageMarginRight: 4, // Slight margin to prevent elements at the edge of the score from getting clipped
  pageHeight: 60000, // Large height to create one continuous page with all systems
  pageWidth: 100, // Adjusted in setOptions()
  adjustPageHeight: true, // Shrink the page height to avoid extra whitespace at the bottom
  adjustPageWidth: false, // Don't shrink page width
  scaleToPageSize: true, // Responsive layout without needing as much manual calculation
  scale: 40, // Adjusted in setOptions()
  spacingStaff: 14, // Vertical spacing
  spacingSystem: 0, // Vertical spacing
  spacingLinear: 0.25, // Horizontal spacing
  spacingNonLinear: 0.6, // Horizontal spacing
  lyricElision: 'narrow', // Lyric elision width (undertie/synalepha)
  lyricHeightFactor: 1.4, // Lyric line spacing
  lyricSize: 4.5, // Lyric size relative to size of notes
  lyricWordSpace: 2.0, // Space between lyric syllables (slightly bigger than default ensures that syllables remain spaced well when wider fonts are set with CSS)
  lyricVerseCollapse: true, // Prevents extra whitespace if there are empty lyric syllables
  lyricNoStartHyphen: true, // Don't draw extra hyphen on the left when a word wraps to the next system
  lyricTopMinMargin: 8.0, // Prevent lyrics from getting too close to notation
  breaks: 'smart', // Prefer breaking at encoded system breaks, but only if they're nearby
  breaksSmartSb: 0.6, // How close nearby system break needs to be for it to be used
  minLastJustification: 0.4, // Justification of last system
  breaksNoWidow: true, // Prevent single measure on last page
  condense: 'auto', // Hide empty staves. Example: "True to the Faith" (1985 Hymns). Requires setting scoreDef@optimize to 'true' in the MEI.
  condenseFirstPage: true, // Allow empty staves in the first system to be hidden
  systemDivider: 'none', // When a score is condensed, Verovio draws dividers between systems by default. This turns them off.
  transpose: '', // Don't transpose by default
  expandNever: true, // Prevent Verovio-generated MIDI from expanding
  mmOutput: false, // Use pixel units, not millimeters
  xmlIdSeed: 1, // Keep generated element IDs consistent between loads
  svgAdditionalAttribute: [
    // Standard MEI attributes
    'staff@n', 'tie@startid', 'slur@startid',
    
    // Positional attributes
    'chord@ch-chord-position', 'note@ch-chord-position', 'rest@ch-chord-position',
    'dir@ch-chord-position', 'harm@ch-chord-position', 'fermata@ch-chord-position',
    'breath@ch-chord-position', 'caesura@ch-chord-position',
    'chord@ch-expanded-chord-position', 'note@ch-expanded-chord-position', 'rest@ch-expanded-chord-position',
    'dir@ch-expanded-chord-position', 'harm@ch-expanded-chord-position', 'fermata@ch-expanded-chord-position',
    'breath@ch-expanded-chord-position', 'caesura@ch-expanded-chord-position',
    
    // Note and rest attributes
    'note@ch-part-id', 'note@ch-melody',
    'rest@ch-part-id', 'rest@ch-melody',
    
    // Lyric attributes
    'verse@ch-section-id', 'verse@ch-secondary', 'verse@ch-chorus',
    'verse@ch-lyric-line-id', 'rend@ch-superscript',
    
    // Additional attributes
    'dir@ch-intro-bracket', 'dir@ch-round-marker', 'dir@ch-section-id',
    'verse@ch-help-text', 'syl@ch-help-text',
  ],
};

// Default options
ChScore.prototype._defaultOptions = {
  layout: 'vertical-scroll',  // 'vertical-scroll', 'horizontal-scroll', 'paginated', 'print'
  scale: 40,                  // Number (exact), or array with two numbers for fit to page (min and max)
  keySignatureId: null,       // Key signature ID or false
  expandScore: false,         // 'intro', 'full-score', or false
  showChordSet: false,        // Chord set ID or false
  showChordSetImages: false,  // true or false
  showFingeringMarks: false,  // true or false
  showMeasureNumbers: false,  // true or false
  showMelodyOnly: false,      // true or false
  headerContent: null,        // HTML string or null
  footerContent: null,        // HTML string or null
  hideSectionIds: [],         // Array of section IDs
  drawBackgroundShapes: [],   // Array of shape class names
  drawForegroundShapes: [],   // Array of shape class names
  customEvents: ['ch:tap', 'ch:scoreload', 'ch:scoredraw', 'ch:midiready', 'ch:pagechange'], // array of custom event types
}

// Header text for each row of labels drawn below the system, in the order the rows stack from
// top to bottom
ChScore.prototype._belowSystemLabelHeaders = {
  'ch-measure-label': 'M:',
  'ch-beat-label': 'B:',
  'ch-chord-position-label': 'CP:',
};

// Geometry of those rows, in SVG units: the first row's baseline below the system, the gap to
// each row after it, how far a rect has to reach past the last baseline to clear its
// descenders, and the right edge of the headers -- far enough right of the system start for
// the longest of them ("CP:") to sit clear of the staff.
ChScore.prototype._belowSystemLabelFirstRow = 800;
ChScore.prototype._belowSystemLabelRowHeight = 450;
ChScore.prototype._belowSystemLabelDescender = 200;
ChScore.prototype._belowSystemLabelHeaderOffset = 700;

// Font size for every label drawn below the system, and for the staff labels beside it
ChScore.prototype._labelFontSize = 350;

// Verovio counts spacingSystem and pageMarginBottom in its own units, which the SVG scales
// differently, so the same row height is a different number of each
ChScore.prototype._verovioSpacingUnit = 90;
ChScore.prototype._verovioMarginUnit = 25;

// Since Verovio 6.2, page margins scale with the music; chorister sets them in screen pixels,
// as earlier versions took them. Verovio refuses (rather than clamps) a margin over 500.
ChScore.prototype._pageMarginsAtScale = function (scale) {
  const margins = Object.fromEntries(Object.entries(this._pageMarginsPx ?? {})
    .map(([name, px]) => [name, Math.min(500, Math.round(px * 100 / scale))]));
  // The brace's room is in Verovio's own units, as it scales with the music; the right margin matches it
  if (this._scoreData?.hasDrawnGroupSymbol) {
    margins.pageMarginLeft = Math.max(margins.pageMarginLeft ?? 0, 35);
    margins.pageMarginRight = Math.max(margins.pageMarginRight ?? 0, 35);
  }
  return margins;
}

ChScore.prototype._keySignatures = {
  major: {
    'g-flat-major':  { mxlFifths: '-6', meiSig: '6f', meiPnameAccid: 'gf', midiPitch: 54, tonality: 'major', name: 'G♭ major' },
    'g-major':       { mxlFifths: '1',  meiSig: '1s', meiPnameAccid: 'g',  midiPitch: 55, tonality: 'major', name: 'G major'  },
    'a-flat-major':  { mxlFifths: '-4', meiSig: '4f', meiPnameAccid: 'af', midiPitch: 56, tonality: 'major', name: 'A♭ major' },
    'a-major':       { mxlFifths: '3',  meiSig: '3s', meiPnameAccid: 'a',  midiPitch: 57, tonality: 'major', name: 'A major'  },
    'b-flat-major':  { mxlFifths: '-2', meiSig: '2f', meiPnameAccid: 'bf', midiPitch: 58, tonality: 'major', name: 'B♭ major' },
    'b-major':       { mxlFifths: '5',  meiSig: '5s', meiPnameAccid: 'b',  midiPitch: 59, tonality: 'major', name: 'B major'  },
    'c-flat-major':  { mxlFifths: '-7', meiSig: '7f', meiPnameAccid: 'cf', midiPitch: 59, tonality: 'major', name: 'C♭ major' },
    'c-major':       { mxlFifths: '0',  meiSig: '0',  meiPnameAccid: 'c',  midiPitch: 60, tonality: 'major', name: 'C major'  },
    'c-sharp-major': { mxlFifths: '7',  meiSig: '7s', meiPnameAccid: 'cs', midiPitch: 61, tonality: 'major', name: 'C# major' },
    'd-flat-major':  { mxlFifths: '-5', meiSig: '5f', meiPnameAccid: 'df', midiPitch: 61, tonality: 'major', name: 'D♭ major' },
    'd-major':       { mxlFifths: '2',  meiSig: '2s', meiPnameAccid: 'd',  midiPitch: 62, tonality: 'major', name: 'D major'  },
    'e-flat-major':  { mxlFifths: '-3', meiSig: '3f', meiPnameAccid: 'ef', midiPitch: 63, tonality: 'major', name: 'E♭ major' },
    'e-major':       { mxlFifths: '4',  meiSig: '4s', meiPnameAccid: 'e',  midiPitch: 64, tonality: 'major', name: 'E major'  },
    'f-major':       { mxlFifths: '-1', meiSig: '1f', meiPnameAccid: 'f',  midiPitch: 65, tonality: 'major', name: 'F major'  },
    'f-sharp-major': { mxlFifths: '6',  meiSig: '6s', meiPnameAccid: 'fs', midiPitch: 66, tonality: 'major', name: 'F# major' },
  },
  minor: {
    'g-minor':       { mxlFifths: '-2', meiSig: '2f', meiPnameAccid: 'g',  midiPitch: 55, tonality: 'minor', name: 'G minor'  },
    'g-sharp-minor': { mxlFifths: '5',  meiSig: '5s', meiPnameAccid: 'gs', midiPitch: 56, tonality: 'minor', name: 'G# minor' },
    'g-flat-minor':  { mxlFifths: '-7', meiSig: '7f', meiPnameAccid: 'gf', midiPitch: 56, tonality: 'minor', name: 'A♭ minor' },
    'a-minor':       { mxlFifths: '0',  meiSig: '0',  meiPnameAccid: 'a',  midiPitch: 57, tonality: 'minor', name: 'A minor'  },
    'a-sharp-minor': { mxlFifths: '7',  meiSig: '7s', meiPnameAccid: 'as', midiPitch: 58, tonality: 'minor', name: 'A# minor' },
    'b-flat-minor':  { mxlFifths: '-5', meiSig: '5f', meiPnameAccid: 'bf', midiPitch: 58, tonality: 'minor', name: 'B♭ minor' },
    'b-minor':       { mxlFifths: '2',  meiSig: '2s', meiPnameAccid: 'b',  midiPitch: 59, tonality: 'minor', name: 'B minor'  },
    'c-minor':       { mxlFifths: '-3', meiSig: '3f', meiPnameAccid: 'c',  midiPitch: 60, tonality: 'minor', name: 'C minor'  },
    'c-sharp-minor': { mxlFifths: '4',  meiSig: '4s', meiPnameAccid: 'cs', midiPitch: 61, tonality: 'minor', name: 'C# minor' },
    'd-minor':       { mxlFifths: '-1', meiSig: '1f', meiPnameAccid: 'd',  midiPitch: 62, tonality: 'minor', name: 'D minor'  },
    'd-sharp-minor': { mxlFifths: '6',  meiSig: '6s', meiPnameAccid: 'ds', midiPitch: 63, tonality: 'minor', name: 'D# minor' },
    'e-flat-minor':  { mxlFifths: '-6', meiSig: '6f', meiPnameAccid: 'ef', midiPitch: 63, tonality: 'minor', name: 'E♭ minor' },
    'e-minor':       { mxlFifths: '1',  meiSig: '1s', meiPnameAccid: 'e',  midiPitch: 64, tonality: 'minor', name: 'E minor'  },
    'f-minor':       { mxlFifths: '-4', meiSig: '4f', meiPnameAccid: 'f',  midiPitch: 65, tonality: 'minor', name: 'F minor'  },
    'f-sharp-minor': { mxlFifths: '3',  meiSig: '3s', meiPnameAccid: 'fs', midiPitch: 66, tonality: 'minor', name: 'F# minor' },
  },
};

ChScore.prototype._getKeySignatures = function (tonality = 'major') {
  return this._keySignatures[tonality];
}

ChScore.prototype._tempoNotes = { 1: 'whole', 2: 'half', 4: 'quarter', 8: 'eighth' };
ChScore.prototype._tempoNoteChars = {
  '': 'whole', '': 'half', '': 'half', '': 'quarter',
  '': 'quarter', '': 'eighth', '': 'eighth',
};
ChScore.prototype._tempoAugmentationDot = '';

// The note a metronome mark counts in, read off the glyph it's engraved with
ChScore.prototype._glyphTempoNote = function (text) {
  for (const character of text ?? '') {
    const tempoNote = this._tempoNoteChars[character];
    if (tempoNote) {
      return text.includes(this._tempoAugmentationDot) ? `${tempoNote}-dotted` : tempoNote;
    }
  }
  return null;
}

// Set default tempo by averaging upper and lower tempo numbers
ChScore.prototype._normalizeTempos = function (tempoElements) {
  const tempos = [];
  for (const tempoElement of tempoElements) {
    const range = this._patterns.tempoRange.exec(tempoElement.textContent);
    if (!range) continue;
    const tempoLower = Number.parseInt(range[1]);
    const tempoUpper = range[2] ? Number.parseInt(range[2]) : tempoLower;
    const tempoDefault = Math.trunc((tempoLower + tempoUpper) / 2);
    const meiUnit = Number.parseInt(tempoElement.getAttribute('mm.unit'));
    const meiDots = Number.parseInt(tempoElement.getAttribute('mm.dots')) || 0;
    const meiNote = this._tempoNotes[meiUnit] ?? null;
    const glyphNote = this._glyphTempoNote(tempoElement.textContent);

    if (meiNote) {
      // A dot adds half of what came before it, so a double-dotted note counts 1.75 beats
      let dottedMultiplier = 1;
      for (let d = 0; d < meiDots; d++) dottedMultiplier += 0.5 ** (d + 1);
      tempoElement.setAttribute('mm', tempoDefault);
      tempoElement.setAttribute('midi.bpm', Math.trunc(tempoDefault * (4 / meiUnit) * dottedMultiplier));
    }

    tempos.push({
      tempoNote: (meiNote && meiDots === 1) ? `${meiNote}-dotted` : (meiNote ?? glyphNote),
      tempoLower: tempoLower,
      tempoUpper: tempoUpper,
      tempoDefault: tempoDefault,
    });
  }
  return tempos;
}

// Every key the score is written in, as slugs ("e-flat-major"), in printed order
ChScore.prototype._getKeySignatureIds = function (tonality = 'major') {
  const keySignatureIds = [];
  for (const element of this._scoreData.meiParsed.querySelectorAll('keySig, scoreDef[key\\.sig], staffDef[key\\.sig]')) {
    const keySignatureId = this._keySignatureIdOf(element, tonality);
    if (keySignatureId && keySignatureId !== keySignatureIds.at(-1)) keySignatureIds.push(keySignatureId);
  }
  return keySignatureIds;
}

// The key an element names -- a keySig, or a scoreDef or staffDef carrying one as attributes --
// as its slug ("e-flat-major"), or null where it names none the table knows. The tonality is
// the element's own @mode unless the caller settles it.
ChScore.prototype._keySignatureIdOf = function (element, tonality = null) {
  const meiSig = element.getAttribute('sig') ?? element.getAttribute('key.sig');
  const meiPname = element.getAttribute('pname') ?? element.getAttribute('key.pname');
  if (meiSig == null && meiPname == null) return null;
  const meiAccid = element.getAttribute('accid') ?? element.getAttribute('key.accid');
  const meiPnameAccid = meiPname ? (meiPname + (['f', 's'].includes(meiAccid) ? meiAccid : '')) : null;
  const mode = tonality ?? element.getAttribute('mode') ?? element.getAttribute('key.mode') ?? 'major';
  const entry = Object.entries(this._getKeySignatures(mode) ?? {})
    .find(([, info]) => info.meiSig === meiSig || info.meiPnameAccid === meiPnameAccid);
  return entry?.[0] ?? null;
}


/********************** Private methods: normalize input data **********************/

// Where every chord position starts and which one each note belongs to, read from the Verovio
// timemap, and the same timemap's spans written onto the sub-measure records the walk above
// created. Naming the place a song changes voicing needs this before the main loop can run,
// since that loop needs the parts this has yet to derive.
ChScore.prototype._indexChordPositions = function (vrvTimemap) {
  const subMeasuresById = this._scoreData.subMeasuresById;
  const qstamps = [];
  const byElementId = {};
  let subMeasure = null;

  const closeSubMeasure = (endQ) => {
    if (!subMeasure) return;
    subMeasure.endQ = endQ;
    subMeasure.durationQ = endQ - subMeasure.startQ;
  };
  for (const entry of vrvTimemap) {
    const onIds = (entry.on ?? []).concat(entry.restsOn ?? []);
    if (entry.measureOn) {
      closeSubMeasure(entry.qstamp);
      subMeasure = subMeasuresById[entry.measureOn];
      if (subMeasure) subMeasure.startQ = entry.qstamp;
    }
    if (onIds.length === 0) continue;
    // One chord position per entry that sounds something, so the next one's number is however
    // many have been written down
    const chordPosition = qstamps.length;
    // The written score is what's being measured, so where a sub-measure is revisited
    // the first time through is the one that counts
    if (subMeasure && subMeasure.firstChordPosition === null) {
      subMeasure.firstChordPosition = chordPosition;
    }
    for (const elementId of onIds) byElementId[elementId] = chordPosition;
    qstamps.push(entry.qstamp);
  }
  const endQ = vrvTimemap.at(-1).qstamp;
  closeSubMeasure(endQ);
  // Trailing bound, so _bisectLeft can place something written at the very end
  qstamps.push(endQ);

  return { qstamps: qstamps, byElementId: byElementId };
}

ChScore.prototype._getInlineVerseNumbers = function (meiParsed) {
  const verseNumbers = [];
  let hasVerseNumberMismatch = false;
  let counter = 1;
  // Get verse numbers based on <label> elements
  const verseLabels = meiParsed.querySelectorAll('verse[ch-lyric-line-id] label');
  const lyricLinesSeen = new Set();
  for (const verseLabel of verseLabels) {
    const lyricElement = verseLabel.closest('verse');
    const verseNumber = Number.parseInt(this._cleanMarker(verseLabel.textContent));
    const lyricLineId = lyricElement.getAttribute('ch-lyric-line-id');
    const lineNumber = this._verseLineNumber(lyricLineId);
    // Only the first label of a lyric line names the line. A score that lays its
    // stanzas out one after another numbers the same line again further in, and that
    // number is the stanza's, not the line's.
    if (lyricLinesSeen.has(lyricLineId)) continue;
    lyricLinesSeen.add(lyricLineId);
    // Skip duplicate verse numbers, as in "Were You There", HHC
    if (verseNumbers.includes(verseNumber)) continue;
    if (verseNumber === lineNumber && verseNumber === counter) {
      verseNumbers.push(verseNumber);
      counter++;
    } else {
      hasVerseNumberMismatch = true;
      break;
    }
  }
  // Handle single-verse songs where the verse doesn't have a label
  if (verseNumbers.length === 0) verseNumbers.push(1);
  return hasVerseNumberMismatch ? [] : verseNumbers;
}

// Render a chord symbol's text as MEI markup. A pure function of @text and @prefix, so the
// result is cached on the chordInfo and reused on every reload.
ChScore.prototype._chordSymbolMarkup = function (chordInfo) {
  let text = chordInfo.text ?? '';
  text = text.replaceAll(this._patterns.chordFlat, '\u200A<rend glyph.auth="smufl">♭</rend>\u200A');
  text = text.replaceAll(this._patterns.chordSharp, '\u200A<rend glyph.auth="smufl">♯</rend>\u200A');
  text = text.replace(this._patterns.chordDigits, '<rend ch-superscript="">$&</rend>');
  if (chordInfo.prefix) text = chordInfo.prefix + ' ' + text;
  return text;
}

ChScore.prototype._normalizeChordSets = function () {
  // Add default chord set
  const harmElements = this._scoreData.meiParsed.querySelectorAll('harm');
  if (harmElements.length > 0) {
    const defaultChordSet = {
      chordSetId: 'default',
      name: 'Default',
      chordPositionRefs: {},
      svgSymbolsUrl: null,
      chordInfoList: [],
    }
    for (const harmElement of harmElements) {
      const chordInfo = {
        prefix: null,
        text: harmElement.textContent.trim().replace('♭', 'b').replace('♯', '#'),
        svgSymbolId: null,
        subMeasureId: harmElement.closest('measure').getAttribute('xml:id'),
        tstamp: harmElement.getAttribute('tstamp'),
      }
      chordInfo.textMarkup = this._chordSymbolMarkup(chordInfo);
      defaultChordSet.chordInfoList.push(chordInfo);
      if (harmElement.getAttribute('ch-chord-position')) {
        const chordPosition = Number.parseInt(harmElement.getAttribute('ch-chord-position'));
        defaultChordSet.chordPositionRefs[chordPosition] = chordInfo;
      }
      harmElement.remove();
    }
    this._scoreData.chordSets.unshift(defaultChordSet);
  }
  this._scoreData.chordSetsById = {};
  for (const chordSet of this._scoreData.chordSets) {
    this._scoreData.chordSetsById[chordSet.chordSetId] = chordSet;
  }
}


/********************** Private methods: normalize parts **********************/

ChScore.prototype._normalizeParts = function (chordPositionIndex) {
  // Parts supplied by the caller win; otherwise build them from a template, deriving one
  // from the engraving when none was given. _derivePartsTemplate always names something --
  // a score with nothing sung is 'I' -- so there is no template-less case to fall back to.
  if (this._scoreData.parts.length === 0) {
    const build = (partsTemplate) => this._buildPartsFromTemplate(
      partsTemplate, this._scoreData.staffNumbers,
      this._scoreData.numChordPositions, this._scoreData.features.hasLyrics,
      chordPositionIndex
    );
    // A supplied template naming a place this score hasn't got is ignored (null)
    this._scoreData.parts = (this._suppliedTemplates.parts ? build(this._suppliedTemplates.parts) : null)
      ?? build(this._derivePartsTemplate(chordPositionIndex));
  }

  this._scoreData.partsById = {};
  for (const part of this._scoreData.parts) {
    this._scoreData.partsById[part.partId] = part;
  }

  // A 'Two-Part' template's melody lines ('P+P', independent lines on separate staves), in
  // the order they sing: part-N sings iteration N, so the order is load-bearing. More than
  // one means two-part; 'Duet' ('PP', one shared staff) yields one. Only ever holds part-N,
  // so a named-voice score ('SATB') leaves it empty however its melody is voiced — which
  // part carries the tune at a given chord position is _staffPartIds' own local list.
  // Each line is alone on its staff: parts sharing staves with the accompaniment ('PC+PC',
  // "Jesus, Lover of My Soul") are voices of one tune, not a melody each.
  const refAt = (part, chordPosition) => Object.entries(part.chordPositionRefs)
    .filter(([position]) => Number(position) <= chordPosition).at(-1)?.[1];
  const aloneOnStaves = (part, chordPosition, staffNumbers) => this._scoreData.parts.every(other => other === part
    || !(refAt(other, chordPosition)?.staffNumbers ?? []).some(staffNumber => staffNumbers.includes(staffNumber)));
  this._scoreData.twoPartMelodyPartIds = Object.values(this._scoreData.partsById)
    .filter(part => /^part-\d+$/.test(part.partId) && Object.entries(part.chordPositionRefs).some(([position, ref]) =>
      ref.isMelody && aloneOnStaves(part, Number(position), ref.staffNumbers ?? [])))
    .map(part => part.partId);
  this._scoreData.features.hasTwoPartMelody = this._scoreData.twoPartMelodyPartIds.length > 1;
}

// Derive a likely parts template heuristically, from what each staff looks like
// A parts template names the voices on each staff, staves joined with '+' and an optional
// '#' melody marker: "0:SATB; 32:SATB#A". What it doesn't write down is inferred the same
// way at both ends by the helpers below, which is what lets a derived template rebuild the
// parts it came from.

// The sections-template flag that makes the template authoritative over the engraving
const CH_FORCE_FLAG = /\/force\b/;

const CH_PART_CHAR_TO_ID = {
  'M': 'melody',
  'S': 'soprano',
  'A': 'alto',
  'T': 'tenor',
  'B': 'bass',
  'P': 'part',
  'D': 'descant',
  'O': 'obbligato',
  'I': 'instrumental',
  'C': 'accompaniment',
};
const CH_PART_ID_TO_CHAR = Object.fromEntries(
  Object.entries(CH_PART_CHAR_TO_ID).map(([char, partId]) => [partId, char]));
// The voices a tune is most likely to be written on, in the order they're preferred
const CH_LIKELY_MELODY_CHARS = 'MSP';

// Which voice carries the tune when the template doesn't mark one. Shared so that deriving a
// template and building parts from it read an unmarked template the same way -- the
// round-trip depends on it.
ChScore.prototype._impliedMelodyChar = function (chars) {
  return [...chars].find(char => CH_LIKELY_MELODY_CHARS.includes(char)) || chars[0];
}

ChScore.prototype._derivePartsTemplate = function (chordPositionIndex) {
  // Nothing is sung, so every staff is an instrument — answered without reading the
  // engraving, which also lets this be asked of a score that has none
  if (!this._scoreData.features.hasLyrics) return 'I';

  // Staves as a template with no chord position on it. Nothing sung anywhere is one 'I'
  // for the score, not one per staff.
  const joinPartsTemplate = staves => staves.some(staff => staff.hasLyrics)
    ? staves.map(staff => staff.partsChars).join('+')
    : 'I';

  const subMeasureData = this._getStaffSubMeasureData();
  const wholeStaves = this._deriveStaffPartsChars(subMeasureData);
  const whole = joinPartsTemplate(wholeStaves);

  // A song announcing this many changes is using its directions for something else
  const CH_MAX_SEGMENT_BOUNDARIES = 6;
  const melodyBoundaries = this._getMelodySwitchBoundaries(subMeasureData, wholeStaves, chordPositionIndex);
  const boundaries = this._mergeSegmentBoundaries(
    this._getPartsSegmentBoundaries(subMeasureData, wholeStaves, chordPositionIndex), melodyBoundaries);
  if (boundaries.length < 2 || boundaries.length > CH_MAX_SEGMENT_BOUNDARIES) return whole;

  // What belongs to the song rather than to a section of it: who sings (a descant joining
  // for the last verse sings throughout) and which staff carries the tune (a section where
  // the melody rests doesn't hand it to the descant above)
  const songFacts = {
    singingStaffNumbers: new Set(wholeStaves.filter(staff => staff.hasLyrics).map(staff => staff.staffNumber)),
    melodyStaffNumber: wholeStaves.find(staff => staff.isMelodyStaff)?.staffNumber ?? null,
  };

  const segments = [];
  for (let b = 0; b < boundaries.length; b++) {
    const endSubMeasure = boundaries[b + 1]?.atSubMeasure ?? Infinity;
    // A voice that has handed the tune over is resting, not gone, so a section it sits out
    // is voiced as the song is; only who carries the tune has changed
    const melodyChar = boundaries[b].melodyChar;
    const voicing = melodyChar ? whole : joinPartsTemplate(this._deriveStaffPartsChars(
      subMeasureData, boundaries[b].atSubMeasure, endSubMeasure, songFacts));
    // The marker goes last in the section: _buildPartsFromTemplate splits a section on '#'
    // before it splits it on '+', so anything after the marker would be read as part of it
    const template = melodyChar && voicing !== 'I' ? `${voicing}#${melodyChar}` : voicing;
    const previous = segments.at(-1);
    // A section that reads the same as the one before it wasn't a change, and an
    // interlude nobody sings says nothing about how the singing around it is voiced
    if (previous && (template === previous.template || voicing === 'I')) continue;
    segments.push({ chordPosition: boundaries[b].chordPosition, template: template });
  }

  // Nothing changed after all, so answer for the whole song
  if (segments.length < 2) return whole;
  return segments.map(segment => `${segment.chordPosition}:${segment.template}`).join('; ');
}

// Where the tune moves off the voice that has been carrying it, as boundaries naming the
// voice that takes it up ("0:SATB; 21:SATB#A; 32:SATB" — the sopranos rest for three
// measures while the altos sing the line). Read from the music rather than from a
// direction, since nothing is written over the staff to announce it.
ChScore.prototype._getMelodySwitchBoundaries = function (subMeasureData, wholeStaves, chordPositionIndex) {
  // Whose tune it is when nothing says otherwise, read the way _buildPartsFromTemplate
  // reads an unmarked template — the first likely melody character. Not staff.isMelodyStaff,
  // which answers for the staff that leads and so names the lower one on a song the men
  // open ("What Was Witnessed in the Heavens"), leaving the switch invisible from there.
  const melodyStaff = wholeStaves.find(staff => staff.hasLyrics
    && [...(staff.partsChars ?? '')].some(char => CH_LIKELY_MELODY_CHARS.includes(char)))
    ?? wholeStaves.find(staff => staff.isMelodyStaff);
  if (!melodyStaff || !chordPositionIndex) return [];

  // A run this short is a voice crossing or a held note, not the tune changing hands
  const CH_MIN_MELODY_SWITCH_MEASURES = 2;

  // Read once per staff: the fallback below asks about every singing staff, and rebuilding
  // this inside that loop would rescan the whole score for each measure of each staff
  const singingLayers = new Map(wholeStaves.map(staff =>
    [staff.staffNumber, this._singingLayersBySubMeasure(subMeasureData, staff.staffNumber)]));
  const carriedBy = singingLayers.get(melodyStaff.staffNumber);
  const topLayer = Math.min(...carriedBy.flatMap(measure => measure.layersWithNotes));
  if (!Number.isFinite(topLayer)) return [];

  // Who carries the tune in each measure the voice that usually carries it is written
  // nothing in. A voice merely resting for a beat leaves the words where they were, so this
  // asks about whole measures — the same reading as "a run of measures with no syllables".
  const carriers = carriedBy.map((measure, smi) => {
    if (measure.layersWithNotes.includes(topLayer)) return null;
    const below = measure.layersWithSyllables.filter(layer => layer > topLayer);
    if (below.length > 0) return { staffNumber: melodyStaff.staffNumber, layer: Math.min(...below) };
    // Nothing at all on the melody's staff: the tune has gone to another staff's singers
    const staff = wholeStaves.find(other => other !== melodyStaff && other.hasLyrics
      && singingLayers.get(other.staffNumber)[smi].layersWithSyllables.length > 0);
    return staff ? { staffNumber: staff.staffNumber, layer: null } : null;
  });

  const boundaries = [];
  const sameCarrier = (a, b) => a && b && a.staffNumber === b.staffNumber && a.layer === b.layer;
  for (let smi = 0; smi < carriers.length;) {
    if (!carriers[smi]) { smi++; continue; }
    let end = smi;
    while (end < carriers.length && sameCarrier(carriers[end], carriers[smi])) end++;

    const carrier = carriers[smi];
    const melodyChar = end - smi < CH_MIN_MELODY_SWITCH_MEASURES
      ? null : this._partsCharForCarrier(wholeStaves, topLayer, carrier);
    if (melodyChar) {
      // Where the voice taking the tune over comes in. Its phrase can start as a pickup in
      // the measure before, which the voice handing over is still singing in, so that
      // measure is searched too — from after the last word sung there by the voice above.
      const sungFrom = Math.max(0, smi - 1);
      const handedOverAt = this._sungChordPositions(
        subMeasureData, chordPositionIndex, melodyStaff.staffNumber, topLayer, sungFrom, smi).at(-1) ?? -1;
      const takesOver = this._sungChordPositions(
        subMeasureData, chordPositionIndex, carrier.staffNumber, carrier.layer, sungFrom, end)
        .find(chordPosition => chordPosition > handedOverAt) ?? null;
      const handsBack = end < carriers.length ? this._sungChordPositions(
        subMeasureData, chordPositionIndex, melodyStaff.staffNumber, topLayer, end, carriers.length, 1)[0] ?? null : null;
      if (takesOver !== null) boundaries.push({ atSubMeasure: smi, chordPosition: takesOver, melodyChar: melodyChar });
      if (handsBack !== null) boundaries.push({ atSubMeasure: end, chordPosition: handsBack, melodyChar: null });
    }
    smi = end;
  }
  return boundaries;
}

// The chord positions one voice of a staff sings a syllable at, over a range of measures, in
// order. Read from the index rather than from @ch-chord-position, which isn't annotated yet
// when the template is being derived. `limit` stops the scan once a caller wanting only the
// first few has them, since the range can be the rest of the score.
ChScore.prototype._sungChordPositions = function (subMeasureData, chordPositionIndex, staffNumber, layer, startSubMeasure, endSubMeasure, limit = Infinity) {
  const inLayer = layer === null ? '' : ` layer[n="${layer}"]`;
  const selector = `staff[n="${staffNumber}"]${inLayer} :is(note, chord):has(syl:not(:empty))`;
  const chordPositions = [];
  for (let smi = startSubMeasure; smi < endSubMeasure && chordPositions.length < limit; smi++) {
    for (const element of subMeasureData.subMeasures[smi].flatMap(
      measureElement => Array.from(measureElement.querySelectorAll(selector)))) {
      // A verse hangs off the chord as readily as off a note, and only notes are indexed
      const note = element.matches('chord') ? element.querySelector('note') : element;
      const chordPosition = chordPositionIndex.byElementId[note?.getAttribute('xml:id')];
      if (chordPosition !== undefined) chordPositions.push(chordPosition);
    }
  }
  return chordPositions;
}

// Which voices of one staff are written notes, and which of them are given syllables, in
// each measure. Read straight from the engraving: @ch-melody is assigned from the template
// this is helping to derive, so it can't be leaned on here.
ChScore.prototype._singingLayersBySubMeasure = function (subMeasureData, staffNumber) {
  return subMeasureData.subMeasures.map(measureElements => {
    // Unioned across the measure: a layer that only sings in its second sub-measure is still
    // singing in the measure
    const layersWithNotes = new Set();
    const layersWithSyllables = new Set();
    for (const measureElement of measureElements) {
      const staff = measureElement.querySelector(`staff[n="${staffNumber}"]`);
      for (const layer of staff?.querySelectorAll('layer') ?? []) {
        const layerNumber = Number.parseInt(layer.getAttribute('n'));
        if (Number.isNaN(layerNumber) || !layer.querySelector('note')) continue;
        layersWithNotes.add(layerNumber);
        if (layer.querySelector('syl:not(:empty)')) layersWithSyllables.add(layerNumber);
      }
    }
    return {
      layersWithNotes: [...layersWithNotes], layersWithSyllables: [...layersWithSyllables],
    };
  });
}

// The template character naming the voice that has taken the tune over — a lower voice of
// the melody's own staff, or the top voice of another staff. Numbered when the same
// character stands for more than one voice in the template ("T2" for Tenor 2 of "TT+BB"),
// which is how _buildPartsFromTemplate's getPartId tells them apart.
ChScore.prototype._partsCharForCarrier = function (wholeStaves, topLayer, carrier) {
  const staff = wholeStaves.find(other => other.staffNumber === carrier.staffNumber);
  const chars = staff?.partsChars ?? '';
  const index = carrier.layer === null ? 0 : carrier.layer - topLayer;
  const char = chars[index];
  if (!char) return null;

  const occurrences = text => [...text].filter(c => c === char).length;
  const allChars = wholeStaves.map(other => other.partsChars ?? '').join('');
  if (occurrences(allChars) < 2) return char;

  const before = chars.slice(0, index)
    + wholeStaves.slice(0, wholeStaves.indexOf(staff)).map(other => other.partsChars ?? '').join('');
  return `${char}${occurrences(before) + 1}`;
}

// Boundaries from the directions and from the tune changing hands, in measure order, each
// carrying whichever melody marker is in force there. A boundary of either kind opens a
// section, so the marker has to be carried across the ones that don't name it.
ChScore.prototype._mergeSegmentBoundaries = function (directionBoundaries, melodyBoundaries) {
  if (melodyBoundaries.length === 0) return directionBoundaries;
  const namesMelody = new Set(melodyBoundaries);

  const boundaries = [];
  let melodyChar = null;
  for (const boundary of [...directionBoundaries, ...melodyBoundaries].sort((a, b) => a.atSubMeasure - b.atSubMeasure)) {
    if (namesMelody.has(boundary)) melodyChar = boundary.melodyChar;
    const previous = boundaries.at(-1);
    if (previous && previous.atSubMeasure === boundary.atSubMeasure) previous.melodyChar = melodyChar;
    else boundaries.push({ ...boundary, melodyChar: melodyChar });
  }
  return boundaries;
}

// What each staff holds in each measure, read once for the whole score. A song that
// changes voicing is read a section at a time, so _getStaffLayoutInfo totals these over
// whatever range it's asked about rather than going back to the engraving each time.
ChScore.prototype._getStaffSubMeasureData = function () {
  // Indexed by sub-measure as engraved: CH_MIN_SEGMENT_SUB_MEASURES and CH_UNSINGABLE_SUB_MEASURES
  // are tuned to it (counted by measure, "It Is Well with My Soul" reads two parts it hasn't).
  // A split's pieces fold back into the <measure> they were cut from -- hence a list per entry.
  const subMeasures = [];
  for (const element of this._scoreData.meiParsed.querySelectorAll('measure')) {
    const subMeasure = this._scoreData.subMeasuresById[element.getAttribute('xml:id')];
    if (subMeasures.length > 0 && subMeasure?.splitFrom) {
      subMeasures.at(-1).push(element);
    } else {
      subMeasures.push([element]);
    }
  }
  const staffDefs = Array.from(this._scoreData.meiParsed.querySelectorAll('staffDef'));

  const byStaff = staffDefs.map(staffDef => ({
    staffNumber: Number.parseInt(staffDef.getAttribute('n')),
    clef: this._getClefRegister(staffDef.querySelector('clef')),
    grandStaffId: staffDef.closest('staffGrp')?.getAttribute('xml:id') ?? null,
    bySubMeasure: subMeasures.map(() => ({
      // Every question a range gets asked reduces to totalling these, so none of it
      // holds on to the engraving it was read from
      voiceCounts: {},
      melodyLayerNotes: 0,
      melodyLayerChordNotes: 0,
      syllables: 0,
      secondVoice: 0,
      sounds: false,
      hasLyricElement: false,
      sung: 0,
      shortOfTwoParts: 0,
      lowerVoiceCantSing: 0,
    })),
  }));

  for (let smi = 0; smi < subMeasures.length; smi++) {
    for (const staffData of byStaff) {
      // A voice can enter, drop out or start singing at a sub-measure boundary, so the whole
      // measure is read before any of it is judged
      const staffElements = subMeasures[smi]
        .map(element => element.querySelector(`staff[n="${staffData.staffNumber}"]`))
        .filter(Boolean);
      if (staffElements.length === 0) continue;
      const subMeasure = staffData.bySubMeasure[smi];

      let syllablePositions = 0;
      let lowerVoiceNotes = 0;
      let secondVoiceEvents = 0;
      let secondVoiceSings = false;
      let mostLayers = 0;
      for (const staff of staffElements) {
        const layers = Array.from(staff.querySelectorAll('layer'));
        this._countMeasureVoices(layers, subMeasure.voiceCounts);
        mostLayers = Math.max(mostLayers, layers.length);
        if (staff.querySelector('verse')) subMeasure.hasLyricElement = true;
        // Some staves number their only layer 2 (a stem-direction convention),
        // so fall back to whichever layer comes first
        const melodyLayer = staff.querySelector('layer[n="1"]') ?? staff.querySelector('layer');
        if (!melodyLayer) continue;
        // (Not a note in parentheses: an alternative for one pass, a chord only as printed)
        const melodyNotes = Array.from(melodyLayer.querySelectorAll('note')).filter(note => note.getAttribute('head.mod') !== 'paren');
        subMeasure.melodyLayerNotes += melodyNotes.length;
        for (const note of melodyNotes) {
          if (note.parentElement?.matches('chord')
            && this._soundingNotes(note.parentElement).length > 1) subMeasure.melodyLayerChordNotes += 1;
        }
        const counts = this._countLowerVoiceNotes(melodyLayer, layers);
        syllablePositions += counts.syllablePositions;
        lowerVoiceNotes += counts.lowerVoiceNotes;
        secondVoiceEvents += counts.secondVoiceEvents;
        // The staff is only compared with the one above where its second voice
        // is singing: silent for the measure, or written a rest, it's tacet
        secondVoiceSings = secondVoiceSings
          || (staff.querySelector('note') !== null && !counts.secondVoiceResting);
      }

      subMeasure.syllables += syllablePositions;
      subMeasure.secondVoice += secondVoiceEvents;
      subMeasure.sounds = subMeasure.sounds || secondVoiceSings;
      // Counted once for the measure, however many sub-measures it is written in
      if (syllablePositions > 0) {
        subMeasure.sung += 1;
        const short = lowerVoiceNotes < syllablePositions;
        if (short) subMeasure.shortOfTwoParts += 1;
        // Whether a staff is accompanied is only asked of one with a second
        // voice engraved as its own layer: a staff of plain single notes is
        // short everywhere, which says nothing about who is harmonizing it
        if (short && mostLayers > 1) subMeasure.lowerVoiceCantSing += 1;
      }
    }
  }

  return { subMeasures: subMeasures, byStaff: byStaff };
}

// Work out heuristically what each staff holds over a range of measures, as staves with
// their parts characters filled in, which _derivePartsTemplate spells out as a template.
ChScore.prototype._deriveStaffPartsChars = function (subMeasureData, startSubMeasure = 0, endSubMeasure = Infinity, songFacts = null) {
  const staves = this._getStaffLayoutInfo(subMeasureData, startSubMeasure, endSubMeasure, songFacts);

  // Nothing is sung here, so there is no voicing to read
  if (!staves.some(staff => staff.hasLyrics)) return staves;

  // The staves braced together in each system, which is what says whether a staff
  // that doesn't sing belongs to the singers or to an instrument of its own. A Map,
  // so a null grandStaffId stays null rather than becoming the string "null".
  const staffSystems = new Map();
  for (const staff of staves) {
    if (!staffSystems.has(staff.grandStaffId)) staffSystems.set(staff.grandStaffId, []);
    staffSystems.get(staff.grandStaffId).push(staff);
  }

  // Two or more staves braced together that nobody sings from are an instrument's
  // own system — a piano's pair of staves — which says the singers are elsewhere
  const singerGroup = staves.find(staff => staff.hasLyrics)?.grandStaffId;
  const accompanimentIsElsewhere = [...staffSystems].some(([grandStaffId, system]) =>
    grandStaffId !== singerGroup && system.length > 1 && system.every(staff => !staff.hasLyrics));

  const melodyIndex = staves.findIndex(staff => staff.isMelodyStaff);

  for (let s = 0; s < staves.length; s++) {
    const staff = staves[s];
    const previous = staves[s - 1];

    // A staff over the melody is an extra line above it: a descant when it sings too,
    // an obbligato when it never does. Only the staff immediately above can be an
    // obbligato — anything higher and silent is playing something else.
    if (s < melodyIndex && staves.length >= 3) {
      if (staff.hasLyrics) {
        staff.partsChars = 'D';
      } else if (s === melodyIndex - 1) {
        staff.partsChars = 'O';
      }
    }

    if (staff.partsChars) continue;

    if (staff.hasLyrics) {
      // Words over chords are several parts sharing a staff, whether written as chords
      // or as layers of their own; either way every word has a note under it. Words over
      // a single line are one part, left 'P' until the run signatures below name it.
      const writtenInParts = staff.hasChordsInMelodyLayer || staff.hasTwoPartCoverage;
      if (writtenInParts && !staff.isAccompanied) {
        staff.partsChars = 'P'.repeat(staff.numParts);
      } else if (staff.numParts === 1 && !staff.hasChordsInMelodyLayer) {
        staff.partsChars = 'P';
      } else {
        // Chorded, but by something that isn't singing along — one voice, and an
        // instrument filling in the harmony on the same staff
        staff.partsChars = 'MC';
      }
    } else if (previous?.hasLyrics && previous.grandStaffId === staff.grandStaffId) {
      // A silent staff braced to a singing one carries on what that staff was: more
      // voices below several sharing a staff, or more accompaniment. A lone vocal line
      // above it doesn't count — that leaves the piano a piano.
      const voicesAbove = previous.partsChars.length > 1 && previous.partsChars.endsWith('P');
      // Braced with the singers while the accompaniment has a system of its own, it's
      // another voice however sparely written. Otherwise it needs chords of its own and
      // the notes to sing the words above: a sparse left hand is an accompaniment.
      const readAsVoices = accompanimentIsElsewhere
        || (staff.hasChordsInMelodyLayer && this._coversWordsAbove(staff, previous));
      staff.partsChars = voicesAbove && readAsVoices ? 'P'.repeat(staff.numParts) : 'C';
    } else {
      staff.partsChars = 'C';
    }
  }

  // Accompaniment almost never gets a staff to itself, so a lone one means the staff
  // above holds the piano's other half — over either singers or just a right hand
  // doubling the melody. A duet keeps up with every syllable; a doubling drops out.
  if (staves.filter(staff => staff.partsChars === 'C').length === 1) {
    for (const staff of staves) {
      if (!staff.hasLyrics || !/^PP+$/.test(staff.partsChars)) continue;
      staff.partsChars = staff.hasTwoPartCoverage ? `${staff.partsChars}C` : 'MC';
    }
  }

  // Name the interchangeable parts, now that every staff is known: which voices
  // "two parts in a treble clef" are depends on what the staves around it hold
  const isParts = staff => /^P+$/.test(staff.partsChars);
  const signature = run => run.map(staff => `${staff.clef}${staff.partsChars.length}`).join('+');

  // Voicings for a run of adjacent staves of interchangeable parts, keyed by each
  // staff's clef and part count — an SATB hymn is two parts over two parts, and
  // the same hymn in open score is four staves of one part each
  const CH_VOICES_BY_STAFF_RUN = {
    'G2+G2': ['SS', 'AA'],
    'F2+F2': ['TT', 'BB'],
    'G2+F2': ['SA', 'TB'],
    'G1+F2': ['S', 'TB'],
    'G2+F1': ['SA', 'B'],
    'G2+G1': ['SS', 'A'],
    'G3+F2': ['SSA', 'TB'],
    'G2+F3': ['SA', 'TTB'],
    'G3+F3': ['SSA', 'TTB'],
    'C2+F2': ['TT', 'BB'],
    'C1+F2': ['T', 'BB'],
    'C2+F1': ['TT', 'B'],
    'C2+C2': ['TT', 'BB'],
    'C2+C1': ['TT', 'B'],
    'C1+C1+F1+F1': ['T', 'T', 'B', 'B'],
    'C1+C1+F1': ['T', 'T', 'B'],
    'C1+F1+F1': ['T', 'B', 'B'],
    'G1+G1+F1+F1': ['S', 'A', 'T', 'B'],
    'G1+G1+F1': ['S', 'A', 'B'],
    'G1+F1+F1': ['S', 'T', 'B'],
  };

  // Three interchangeable parts on a staff of their own, by clef — a men's-voice clef
  // has no soprano, like a bass clef. Four on one staff stay 'PPPP': 'SSAA' reads back
  // as two staves of two, moving half of them onto the staff below.
  const trioByClef = { 'G': 'SSA', 'F': 'TTB', 'C': 'TTB' };
  
  for (let s = 0; s < staves.length; s++) {
    if (!isParts(staves[s])) continue;

    // The whole run of staves written as parts, which is what names them
    let end = s;
    while (end + 1 < staves.length && isParts(staves[end + 1])) end++;
    const run = staves.slice(s, end + 1);

    const whole = CH_VOICES_BY_STAFF_RUN[signature(run)];
    if (whole) {
      run.forEach((staff, index) => { staff.partsChars = whole[index]; });
      s = end;
      continue;
    }

    // No voicing for the run as a whole, so take the largest piece of it that is
    // named, and fall back to naming a staff on its own
    for (let r = 0; r < run.length; r++) {
      const pair = CH_VOICES_BY_STAFF_RUN[signature(run.slice(r, r + 2))];
      if (pair) {
        [run[r].partsChars, run[r + 1].partsChars] = pair;
        r++;
        continue;
      }
      if (run[r].partsChars.length === 3) run[r].partsChars = trioByClef[run[r].clef] ?? run[r].partsChars;
    }
    s = end;
  }

  // A lone part no voicing claimed, read by what shares its staff system: alone on a
  // staff it's the voice by itself, maybe unaccompanied ('M'); braced only to silent
  // staves it's an accompanied melody ('MC'); braced to another voice it stays a part.
  for (const staff of staves) {
    if (staff.partsChars !== 'P') continue;
    const system = staffSystems.get(staff.grandStaffId);
    if (!staff.hasLyrics) staff.partsChars = 'C';
    else if (system.length === 1) staff.partsChars = 'M';
    else if (system.filter(other => other.hasLyrics).length === 1) staff.partsChars = 'MC';
  }

  return staves;
}

// What each staff looks like over a range of measures. Chord positions aren't annotated
// yet, so a staff's first lyric is located by the measure it falls in. The range is the
// whole score unless a section is read on its own, when `songFacts` supplies the two
// things a section must not answer for itself: who sings, and who carries the tune.
ChScore.prototype._getStaffLayoutInfo = function (subMeasureData, startSubMeasure = 0, endSubMeasure = Infinity, songFacts = null) {
  const staves = [];
  const end = Math.min(endSubMeasure, subMeasureData.subMeasures.length);

  for (const staffData of subMeasureData.byStaff) {
    const voiceCounts = {};
    let melodyLayerNotes = 0;
    let melodyLayerChordNotes = 0;
    let firstLyricSubMeasure = null;
    let subMeasuresLowerVoiceCantSing = 0;
    let sungSubMeasures = 0;
    let subMeasuresShortOfTwoParts = 0;
    // Kept at each sub-measure's own index, so a staff that rests through a passage can be
    // compared with the one above it over the sub-measures it plays. _coversWordsAbove skips
    // the gaps, which is what keeps a section's reading to the sub-measures in it.
    const syllablesBySubMeasure = [];
    const secondVoiceBySubMeasure = [];
    const soundsBySubMeasure = [];

    for (let smi = startSubMeasure; smi < end; smi++) {
      const subMeasure = staffData.bySubMeasure[smi];
      for (const [voices, count] of Object.entries(subMeasure.voiceCounts)) {
        voiceCounts[voices] = (voiceCounts[voices] ?? 0) + count;
      }
      melodyLayerNotes += subMeasure.melodyLayerNotes;
      melodyLayerChordNotes += subMeasure.melodyLayerChordNotes;
      if (subMeasure.syllables) syllablesBySubMeasure[smi] = subMeasure.syllables;
      if (subMeasure.secondVoice) secondVoiceBySubMeasure[smi] = subMeasure.secondVoice;
      if (subMeasure.sounds) soundsBySubMeasure[smi] = true;
      sungSubMeasures += subMeasure.sung;
      subMeasuresShortOfTwoParts += subMeasure.shortOfTwoParts;
      subMeasuresLowerVoiceCantSing += subMeasure.lowerVoiceCantSing;
      if (firstLyricSubMeasure === null && subMeasure.hasLyricElement) firstLyricSubMeasure = smi;
    }

    // Whether the staff is written as chords, rather than merely containing one:
    // a line with a couple of divisi notes, or an alternate note for a second
    // time through, is still one part
    const hasChordsInMelodyLayer = melodyLayerChordNotes * 2 > melodyLayerNotes;

    // How many voices share the staff, by how many notes sound together — two can share
    // a chord in one measure and split into layers in the next. The commonest number wins
    // rather than the largest, so one divisi chord in a cadence doesn't make it three.
    const voices = Object.keys(voiceCounts).map(Number);
    const numParts = voices.length === 0 ? 1
      : voices.reduce((best, n) => voiceCounts[n] > voiceCounts[best] ? n : best, voices[0]);

    const CH_UNSINGABLE_SUB_MEASURES = 3;
    staves.push({
      staffNumber: staffData.staffNumber,
      clef: staffData.clef,
      hasLyrics: songFacts
        ? songFacts.singingStaffNumbers.has(staffData.staffNumber)
        : firstLyricSubMeasure !== null,
      firstLyricSubMeasure: firstLyricSubMeasure,
      hasChordsInMelodyLayer: hasChordsInMelodyLayer,
      // The staff is harmonized by an instrument, not by other singers — read per
      // section, since that changing is what "0:Unison; 78:SATB" describes
      isAccompanied: subMeasuresLowerVoiceCantSing >= CH_UNSINGABLE_SUB_MEASURES,
      // Enough notes under the melody, everywhere it sings, for a second voice to
      // sing every word with it — whether as chords or as a layer of its own
      hasTwoPartCoverage: sungSubMeasures > 0 && subMeasuresShortOfTwoParts === 0,
      syllablesBySubMeasure: syllablesBySubMeasure,
      // What a second voice on this staff would have to sing with, whether the
      // staff carries words of its own or not, and where it plays at all
      secondVoiceBySubMeasure: secondVoiceBySubMeasure,
      soundsBySubMeasure: soundsBySubMeasure,
      numParts: numParts,
      grandStaffId: staffData.grandStaffId,
      isMelodyStaff: false,
      partsChars: null,
    });
  }

  // The melody is on the staff that starts singing first. Staves above it sing
  // over it rather than carrying it, whatever number they happen to be — an
  // introduction on its own staves can leave the melody well down the system.
  const singingStaves = staves.filter(staff => staff.hasLyrics);
  const melodyStaff = songFacts
    ? staves.find(staff => staff.staffNumber === songFacts.melodyStaffNumber)
    : singingStaves.reduce((earliest, staff) =>
      staff.firstLyricSubMeasure < earliest.firstLyricSubMeasure ? staff : earliest, singingStaves[0]);
  if (melodyStaff) melodyStaff.isMelodyStaff = true;

  return staves;
}

// Where the song might change its voicing, from the directions over the staves. A change
// is announced — "Harmony", "Unison", "Sop 1" — but in whatever words the engraver chose,
// so every direction is a candidate; sections that read the same are merged again.
ChScore.prototype._getPartsSegmentBoundaries = function (subMeasureData, wholeStaves, chordPositionIndex) {
  const accompanimentStaves = new Set(wholeStaves
    .filter(staff => !staff.hasLyrics || staff.partsChars === 'C')
    .map(staff => String(staff.staffNumber)));

  // The chord position an element is attached to, by @startid or @tstamp — the same
  // reading the @ch-chord-position pass makes, from the index rather than the annotations
  const indexedChordPosition = (element, subMeasureId) => {
    if (!chordPositionIndex) return null;

    const startid = element.getAttribute('startid')?.substring(1);
    if (startid && startid in chordPositionIndex.byElementId) return chordPositionIndex.byElementId[startid];

    const subMeasureInfo = this._scoreData.subMeasuresById[subMeasureId];
    const tstamp = Number.parseFloat(element.getAttribute('tstamp'));
    if (tstamp && subMeasureInfo?.startQ != null) {
      // Against the pre-pass index, since _scoreData.chordPositions isn't built yet
      const qstamp = this._tstampToQstamp(
        tstamp, subMeasureInfo.startQ, subMeasureInfo.endQ, subMeasureInfo.timeSignature[1]);
      return this._bisectLeft(chordPositionIndex.qstamps, qstamp);
    }

    // Nothing to place it by: the measure it sits in is as close as this gets
    return subMeasureInfo?.firstChordPosition ?? null;
  };

  // Text that isn't a direction but is engraved as one. Could be guitar chords, hand and octave marks, and jumps/navigation, etc.
  const CH_CHORD_SYMBOL = /^\(?[A-G][#b♯♭]?(m|maj|min|dim|aug|sus|add|°|ø)?\d*(\/[A-G][#b♯♭]?)?\)?$/;
  const CH_FALSE_POSITIVE = /^(r\.?h\.?|l\.?h\.?|8vb|8va|simile|sim\.|[()]|[➀-➓]|[0-9]+\.?)$/i;

  const boundaries = [{ atSubMeasure: 0, chordPosition: 0 }];
  for (let smi = 1; smi < subMeasureData.subMeasures.length; smi++) {
    // Tempo and dynamic marks are elements of their own, so most of what is written over
    // a staff isn't a <dir>. Of what is, anything addressed to the singers is placed above
    // or below the staff — guitar chords carry no placement — and navigation is named.
    const marks = subMeasureData.subMeasures[smi].flatMap(measureElement => Array.from(
      measureElement.querySelectorAll('dir[place]:not([type="coda"], [type="tocoda"], [type="segno"], [type="dalsegno"], [type="dacapo"], [type="fine"])')));
    for (const dir of marks) {
      const staff = dir.getAttribute('staff');
      if (staff && accompanimentStaves.has(staff)) continue;
      const text = dir.textContent.trim();
      if (!text || text === '⌜' || text === '⌝') continue;
      if (CH_CHORD_SYMBOL.test(text) || CH_FALSE_POSITIVE.test(text)) continue;
      // Nor words starting lowercase, read along with the music: a pronunciation line under the
      // words ("(frer li-sher guh-burts-tahk)"), "dolce". Nor a number: which pass, octave or beat
      // ("2nd time", "(4th verse)", "8va bassa", "2박으로 지휘"). Who sings is named capitalized
      // ("Unison", "Duet", "Women"); a script without case still counts
      if (/^[(\[]?[\p{Ll}\d]/u.test(text)) continue;

      // Against the sub-measure it is written in, since a @tstamp counts from there
      const chordPosition = indexedChordPosition(
        dir, dir.closest('measure').getAttribute('xml:id'));
      if (chordPosition === null) continue;
      boundaries.push({ atSubMeasure: smi, chordPosition: chordPosition });
      // One direction per measure is enough — the rest only mark the same place again
      break;
    }
  }

  // A boundary is only worth taking if the section it opens is long enough to read — three
  // sub-measures is already the threshold at which a staff counts as accompanied. Where
  // directions cluster this keeps the last, which is where the music actually changes.
  const CH_MIN_SEGMENT_SUB_MEASURES = 4;
  return boundaries.filter((boundary, b) => {
    const next = boundaries[b + 1]?.atSubMeasure ?? subMeasureData.subMeasures.length;
    return b === 0 || next - boundary.atSubMeasure >= CH_MIN_SEGMENT_SUB_MEASURES;
  });
}

// The parts as a template, the mirror of _buildPartsFromTemplate: one segment per chord
// position a part starts at, staves joined with '+', and a melody marker only where the
// template would otherwise read as naming a different part.
ChScore.prototype._convertPartsToTemplate = function (parts, form = 'chord-position') {
  const staffNumbers = this._scoreData.staffNumbers;
  // 'soprano-2' and 'soprano' are the same char: which one a char means is positional,
  // and _buildPartsFromTemplate numbers them back the same way
  const charOf = (partId) => CH_PART_ID_TO_CHAR[partId.replace(/-\d+$/, '')] ?? 'I';

  const chordPositions = [...new Set(parts.flatMap(part =>
    Object.keys(part.chordPositionRefs ?? {}).map(key => Number.parseInt(key))))]
    .sort((a, b) => a - b);

  const segments = [];
  for (const chordPosition of chordPositions) {
    const charsByStaff = staffNumbers.map(() => '');
    let melodyChar = null;
    for (const part of parts) {
      const ref = part.chordPositionRefs?.[chordPosition];
      if (!ref) continue;
      const char = charOf(part.partId);
      for (const staffNumber of ref.staffNumbers ?? []) {
        const index = staffNumbers.indexOf(staffNumber);
        if (index !== -1) charsByStaff[index] += char;
      }
      if (ref.isMelody && melodyChar === null) melodyChar = char;
    }
    // A segment nobody sings is 'I' however many staves play it, the way joinPartsTemplate
    // writes it in _derivePartsTemplate
    const hasVocal = parts.some(part => part.isVocal && part.chordPositionRefs?.[chordPosition]);
    let template = hasVocal ? (charsByStaff.filter(chars => chars).join('+') || 'I') : 'I';
    // Only where the marker says something the template doesn't already imply
    if (melodyChar && template !== 'I'
      && melodyChar !== this._impliedMelodyChar(template.replace(/\+/g, ''))) {
      template += `#${melodyChar}`;
    }
    segments.push({ chordPosition: chordPosition, template: template });
  }

  if (segments.length === 0) return 'I';
  if (segments.length === 1 && segments[0].chordPosition === 0) return segments[0].template;
  return segments.map(segment =>
    `${this._writeTemplatePosition(segment.chordPosition, form)}:${segment.template}`).join('; ');
}

ChScore.prototype._buildPartsFromTemplate = function (partsTemplate, staffNumbers, numChordPositions, hasLyrics, chordPositionIndex = null) {
  // Pad with accompaniment or instrumental staves (will be skipped later if not needed)
  const padChar = hasLyrics ? 'C' : 'I';
  const padding = staffNumbers.map(() => padChar).join('+');
  const polyphonicChars = 'IC';
  const vocalChars = 'MSATBPD';

  const normalizedPartsTemplate = (
    (partsTemplate || padding).replace(/\s/g, '') // Remove whitespace
    .replaceAll('Melody', 'M') // Melody alone without accompaniment
    .replaceAll('Soprano', 'S')
    .replaceAll('Alto', 'A')
    .replaceAll('Tenor', 'T')
    .replaceAll('Bass', 'B')
    .replaceAll('Descant', 'D')
    .replaceAll('Obbligato', 'O')
    .replaceAll('Instrumental', 'I')
    .replaceAll('Accompaniment', 'C')
    .replaceAll('Solo', 'MC') // Melody and accompaniment
    .replaceAll('Unison', 'MC') // Melody and accompaniment
    .replaceAll('Two-Part', 'P+P') // Two parts on separate staves
    .replaceAll('Duet', 'PP') // Two parts on the same staff
    .replaceAll('SATB', 'SA+TB') // Two staves
    .replaceAll('SSAA', 'SS+AA') // Two staves
    .replaceAll('AATT', 'AA+TT') // Two staves
    .replaceAll('TTBB', 'TT+BB') // Two staves
    .replaceAll('#;', ';') // Unspecified melody part
  );

  // A segment with no position of its own starts at the top of the song
  const partsTemplates = normalizedPartsTemplate.split(';')
    .map(segment => segment.includes(':') ? segment : `0:${segment}`);

  // The parts template is read before the timemap walk has filled the measure records in, so
  // a `measure@beat` position is resolved against the index that walk is built from
  const templateQstamps = chordPositionIndex?.qstamps ?? null;
  let syllables;
  const syllableIndex = () => syllables ??= this._templateSyllableIndex(chordPositionIndex?.byElementId);

  function getPartId(char, previousChars, splitPartChars) {
    let partId = CH_PART_CHAR_TO_ID[char[0]];

    // Handle Soprano 1, Soprano 2, etc.
    let n = null;
    if (char.length > 1 && /\d/.test(char[1])) {
      n = Number.parseInt(char[1]);
    } else if (splitPartChars.includes(char)) {
      n = previousChars.split('').filter(c => c === char).length + 1;
    }
    if (n !== null) partId = `${partId}-${n}`;
    return partId;
  }

  // TODO: Support localized part names
  function getPartName(partId) {
    const capitalizedWords = [];
    for (const word of partId.split('-')) {
      const capitalizedWord = word[0].toUpperCase() + word.slice(1);
      capitalizedWords.push(capitalizedWord);
    }
    return capitalizedWords.join(' ');
  }

  // Identify parts that need to be split (ex: Soprano 1 and Soprano 2)
  let splitPartChars = '';
  for (const partsTemplate of partsTemplates) {
    const chars = partsTemplate.split(':').pop().split('#')[0].replace(/\+/g, '');
    for (const char of chars) {
      const count = chars.split('').filter(c => c === char).length;
      if (count > 1 && !splitPartChars.includes(char) && !polyphonicChars.includes(char)) {
        splitPartChars += char;
      }
    }
  }

  // Build chord position ranges
  const partInfoByPartId = {};
  for (let vm = 0; vm < partsTemplates.length; vm++) {
    const [chordPositionStr, charsAndMelody] = partsTemplates[vm].split(':');
    const chordPosition = this._resolveTemplatePosition(
      chordPositionStr, numChordPositions, { syllableIndex, qstamps: templateQstamps });
    if (chordPosition === null) {
      console.warn(`Ignoring parts template: "${chordPositionStr}" names a position this score hasn't got.`);
      return null;
    }

    // Get melody part
    let chars, melodyChar;
    if (charsAndMelody.includes('#')) {
      [chars, melodyChar] = charsAndMelody.split('#');
    } else {
      chars = charsAndMelody;
      melodyChar = this._impliedMelodyChar(chars);
    }
    const melodyPartId = getPartId(melodyChar, '', splitPartChars);
    // 'Two-Part' ('P+P') splits into part-1, part-2, … but the melody char above always
    // resolves to the first. Both are independent melody lines, so flag every part-N.
    // Requiring 'P' in more than one '+'-separated staff segment keeps 'Duet' ('PP', one
    // shared staff) out.
    const staffSegmentsWithP = chars.split('+').filter(segment => segment.includes('P')).length;
    const isTwoPartMelody = melodyChar === 'P' && splitPartChars.includes('P') && staffSegmentsWithP > 1;

    let staffNumber = 1;
    chars = `${chars}+${padding}`;
    for (let cr = 0; cr < chars.length; cr++) {
      const char = chars[cr];
      if (char === '+') {
        staffNumber++;
        if (staffNumbers.includes(staffNumber)) {
          continue;
        } else {
          break;
        }
      }
      const partId = getPartId(char, chars.slice(0, cr), splitPartChars);
      if (!(partId in partInfoByPartId)) {
        partInfoByPartId[partId] = {
          partId: partId,
          name: getPartName(partId),
          isVocal: vocalChars.includes(char),
          placement: polyphonicChars.includes(char) ? 'full' : 'auto',
          chordPositionRefs: {},
        };
      }
      if (!(chordPosition in partInfoByPartId[partId].chordPositionRefs)) {
        partInfoByPartId[partId].chordPositionRefs[chordPosition] = {
          isMelody: isTwoPartMelody ? partId.startsWith('part-') : partId === melodyPartId,
          staffNumbers: [],
          lyricLineIds: null, // TODO: Fill in lyric line IDs
        };
      }
      partInfoByPartId[partId].chordPositionRefs[chordPosition].staffNumbers.push(staffNumber);
    }

    // A part this segment doesn't name has stopped playing here. Unsaid, it goes on:
    // _staffPartIds holds the last ref at or before a chord position for the rest of the song,
    // so a descant the voicing drops would keep claiming a voice. An empty staff list is how a
    // part says it has stopped, and _staffPartIds already passes over a ref naming no staff.
    for (const partInfo of Object.values(partInfoByPartId)) {
      if (chordPosition in partInfo.chordPositionRefs) continue;
      partInfo.chordPositionRefs[chordPosition] = {
        isMelody: false,
        staffNumbers: [],
        lyricLineIds: null,
      };
    }
  }

  // Build parts list
  const parts = [];
  let accompanimentIndex = null;
  const entries = Object.entries(partInfoByPartId);
  for (let pt = 0; pt < entries.length; pt++) {
    const [partId, partInfo] = entries[pt];
    if (partId === 'accompaniment') accompanimentIndex = pt;
    parts.push(partInfo);
  }
  // Move accompaniment to the end of the list
  if (accompanimentIndex !== null) {
    parts.push(parts.splice(accompanimentIndex, 1)[0]);
  }

  return parts;
}

// An element's timed events in document order, looking through the containers that can
// wrap them
ChScore.prototype._layerEvents = function (element, events = []) {
  for (const child of element.children) {
    if (child.matches('note, chord, rest, space, mRest')) events.push(child);
    else if (child.matches('beam, tuplet, graceGrp, bTrem, fTrem')) this._layerEvents(child, events);
  }
  return events;
}

// When an element carrying no chord position of its own sounds, as a qstamp. Its onset is
// everything before it in its own layer, which is the only thing that places an invisible
// <space>: it isn't in Verovio's timemap, so nothing else says where it is.
//
// The sub-measure comes from the element rather than the caller's walk, so it doesn't depend
// on that walk having reached the right one.
ChScore.prototype._qstampOfUnnumbered = function (element) {
  const layer = element?.closest('layer');
  const subMeasureId = element?.closest('measure')?.getAttribute('xml:id');
  const subMeasureInfo = this._scoreData.subMeasuresById?.[subMeasureId];
  if (!layer || subMeasureInfo?.startQ == null) return null;

  let wholeNotes = 0;
  for (const timed of layer.querySelectorAll('note, rest, space, chord')) {
    if (timed === element) break;
    // A chord carries the duration its notes share, so the notes inside don't count again
    if (timed.matches('note') && timed.parentElement?.matches('chord')) continue;
    wholeNotes += this._wholeNotesOf(timed) ?? 0;
  }
  return subMeasureInfo.startQ + (wholeNotes * 4);
}

// What a note or rest is worth as a fraction of a whole note, tuplets included — a triplet
// eighth inside <tuplet num="3" numbase="2"> is 1/8 × 2/3. Null where it carries no @dur.
ChScore.prototype._wholeNotesOf = function (element) {
  const dur = Number.parseInt(element.getAttribute('dur'));
  if (!dur) return null;
  const dots = Number.parseInt(element.getAttribute('dots')) || 0;
  return (1 / dur) * (2 - Math.pow(2, -dots)) * this._meiTupletRatio(element);
}

// The single rest worth that many whole notes, or null where no plain rest is (5/8 of a
// whole note has to stay written as more than one)
ChScore.prototype._restAttributesFor = function (wholeNotes) {
  for (const dots of [0, 1, 2]) {
    const dotted = 2 - Math.pow(2, -dots);
    const dur = Math.round(dotted / wholeNotes);
    if (dur >= 1 && dur <= 128 && (dur & (dur - 1)) === 0
      && Math.abs(dotted / dur - wholeNotes) < 1e-9) return { dur, dots };
  }
  return null;
}

// How often each number of voices sounds together across one staff of one measure,
// as a tally keyed by that number. Kept per measure so a range of them can be totalled
// without going back to the engraving — see _getStaffSubMeasureData.
// An event's notes that sound as a part: not one printed in parentheses, an alternative for one
// pass or an optional note ("2nd time" under a chord), which leaves its line one part
ChScore.prototype._soundingNotes = function (event) {
  const notes = event.matches('note') ? [event] : event.matches('chord') ? Array.from(event.querySelectorAll('note')) : [];
  return notes.filter(note => note.getAttribute('head.mod') !== 'paren');
}

ChScore.prototype._countMeasureVoices = function (layers, counts = {}) {
  const eventsByLayer = layers.map(layer => this._layerEvents(layer));
  // Verovio writes @dur.ppq when it converts MusicXML, but MEI and ABC scores may not have it,
  // so their durations come from the written note values. The two are in different units, so a
  // measure uses one or the other. Whole ticks keep tuplets in separate layers lined up: this
  // many to a quarter note divides evenly by triplets, quintuplets and septuplets of 64ths.
  const CH_TICKS_PER_QUARTER = 6720;
  const hasPpq = eventsByLayer.some(events => events.some(event => event.hasAttribute('dur.ppq')));
  const durationOf = event => (hasPpq
    ? Number.parseInt(event.getAttribute('dur.ppq') ?? '0')
    : Math.round(this._meiDurationTstamps(event) * CH_TICKS_PER_QUARTER)) || 0;

  const spans = [];
  for (const events of eventsByLayer) {
    let time = 0;
    for (const event of events) {
      const notes = this._soundingNotes(event).length;
      const duration = durationOf(event);
      if (notes > 0) spans.push({ start: time, end: time + duration, notes });
      time += duration;
    }
  }

  // Sweep the spans in time order rather than re-totalling them at every onset. A
  // span sounds through an onset once started and before ended, so both its start and
  // its end apply at any onset at or after them — no ordering left to settle.
  const events = [];
  for (const span of spans) {
    if (span.end <= span.start) continue;
    events.push({ time: span.start, delta: span.notes });
    events.push({ time: span.end, delta: -span.notes });
  }
  events.sort((a, b) => a.time - b.time);

  const onsets = [...new Set(spans.map(span => span.start))].sort((a, b) => a - b);
  let next = 0;
  let sounding = 0;
  for (const onset of onsets) {
    while (next < events.length && events[next].time <= onset) sounding += events[next++].delta;
    if (sounding > 0) counts[sounding] = (counts[sounding] ?? 0) + 1;
  }
  return counts;
}

// How many syllables the melody sings in this measure, and how many notes the voice
// below has to sing them with. A piano's right hand doubling a line holds one note
// under several syllables; a real second voice articulates every one.
ChScore.prototype._countLowerVoiceNotes = function (melodyLayer, layers) {
  const sungPositions = Array.from(melodyLayer.querySelectorAll('chord, note'))
    .filter(element => element.matches('chord') || !element.closest('chord'))
    .filter(element => element.querySelector('verse'));

  // Each verse counted on its own: stacked verses break words differently, and the
  // sparsest line is what the voice below has to keep up with.
  const lineNumbers = new Set();
  for (const lyricElement of melodyLayer.querySelectorAll('verse')) {
    lineNumbers.add(lyricElement.getAttribute('n') ?? '1');
  }
  // Syllable positions, not lyric elements: a note carrying four stanzas is
  // still one place where a syllable is sung, and a syllable held over several
  // notes is one place too
  const syllablePositions = sungPositions.length === 0 ? 0
    : Math.min(...Array.from(lineNumbers, lineNumber =>
        sungPositions.filter(element => element.querySelector(`verse[n="${lineNumber}"]`)).length));

  // The lower voice sounds once per chord it shares with the melody, plus once
  // per note of its own
  let lowerVoiceNotes = melodyLayer.querySelectorAll('chord').length;
  // Rests count wherever they fall, the melody layer included: on a staff written in
  // chords a rest silences every voice on it, and a part entering or leaving a tacet
  // passage mid-measure is marked by nothing else.
  let secondVoiceRests = melodyLayer.querySelectorAll('rest, mRest, space').length;
  for (const layer of layers) {
    if (layer === melodyLayer) continue;
    const chordNotes = layer.querySelectorAll('chord note').length;
    lowerVoiceNotes += layer.querySelectorAll('note, chord').length - chordNotes;
    secondVoiceRests += layer.querySelectorAll('rest, mRest, space').length;
  }

  // A voice written a rest here has somewhere to be and isn't singing this measure —
  // which is a part resting, not a part missing. Where nothing is written for it
  // at all, there was never a second voice to rest.
  const secondVoiceResting = lowerVoiceNotes === 0 && secondVoiceRests > 0;

  return {
    syllablePositions,
    lowerVoiceNotes,
    // What the voice has to answer for the words above: the notes it sings, and
    // the rests that say it isn't meant to be singing them
    secondVoiceEvents: lowerVoiceNotes + secondVoiceRests,
    secondVoiceResting,
  };
}

// Whether a silent staff has notes enough to be singing the words above it. Only the
// measures it plays in count: a staff resting under a whole verse isn't failing to
// sing it — it's tacet, and its rests say so.
const CH_COVERED_FRACTION = 0.95;
ChScore.prototype._coversWordsAbove = function (staff, singingStaff) {
  let secondVoiceNotes = 0;
  let syllablePositions = 0;
  for (let smi = 0; smi < staff.soundsBySubMeasure.length; smi++) {
    if (!staff.soundsBySubMeasure[smi]) continue;
    const syllables = singingStaff.syllablesBySubMeasure[smi] ?? 0;
    // A measure counts as covered at most once: spare notes in one measure say
    // nothing about a measure where the voice came up short
    secondVoiceNotes += Math.min(staff.secondVoiceBySubMeasure[smi] ?? 0, syllables);
    syllablePositions += syllables;
  }
  return secondVoiceNotes >= CH_COVERED_FRACTION * syllablePositions;
}

// Which voices a clef puts on the staff: 'G' treble, 'F' bass, 'C' men's voices. A
// treble clef marked to sound an octave lower is how modern engraving writes a tenor
// line, so it says what a C clef says — no sopranos — and is read the same way.
ChScore.prototype._getClefRegister = function (clef) {
  const shape = clef?.getAttribute('shape') ?? null;
  const soundsOctaveLower = clef?.getAttribute('dis') === '8'
    && clef?.getAttribute('dis.place') === 'below';
  return shape === 'G' && soundsOctaveLower ? 'C' : shape;
}


/********************** Private methods: normalize sections **********************/

// Add a section id to a verse (or label) element's space-separated @ch-section-id, if not
// already present.
ChScore.prototype._addSectionId = function (element, sectionId) {
  const existing = element.getAttribute('ch-section-id')?.split(' ').filter(Boolean) ?? [];
  if (existing.includes(sectionId)) return;
  element.setAttribute('ch-section-id', [...existing, sectionId].join(' '));
}

// A sections template lists the sections in the order they're sung, each a section character
// followed by the ranges it covers: "I(0-25[2,3]); V(0-32[2,3]:2.1); C(32-65:below)".
// What it doesn't write down is inferred the same way at both ends by the helpers below,
// which is what lets a derived template rebuild the sections it came from.

const CH_SECTION_CHAR_TO_TYPE = {
  // Vocal sections
  'V': 'verse',
  'C': 'chorus',
  'B': 'bridge',
  // Instrumental sections
  'I': 'introduction',
  'N': 'interlude',
  // Generic sections
  'S': 'section',
};
const CH_SECTION_TYPE_TO_CHAR = Object.fromEntries(
  Object.entries(CH_SECTION_CHAR_TO_TYPE).map(([char, type]) => [type, char]));
// Nobody sings these, so an unwritten lyric location means no lyric lines rather than all of
// them -- the same distinction _getIntroSectionFromChordPositions draws by hand
const CH_INSTRUMENTAL_SECTION_TYPES = ['introduction', 'interlude'];

// The number each section carries within its type, answered for the whole list at once
// because a chorus's depends on where the verses are. Verses count from 1; a chorus counts
// from 0 when the song opens with one, since an initial chorus belongs to no verse yet, and
// from 1 otherwise; every other type counts from 1.
ChScore.prototype._numberSections = function (sectionTypes) {
  const firstVerseIndex = sectionTypes.indexOf('verse');
  const counters = {};
  return sectionTypes.map((type, index) => {
    if (!(type in counters)) {
      counters[type] = type === 'chorus' && firstVerseIndex !== -1 && index < firstVerseIndex ? 0 : 1;
    }
    return counters[type]++;
  });
}

// What a section is keyed and called by, from its type and its number within that type.
// Only verses carry a marker, so only a verse's name shows its number.
ChScore.prototype._sectionIdentity = function (type, number) {
  const marker = type === 'verse' ? String(number) : null;
  return {
    // The first introduction stays unnumbered: 'introduction' is the id the hideSectionIds
    // option documents and matches against
    sectionId: type === 'introduction' && number === 1 ? 'introduction' : `${type}-${number}`,
    name: this._stanzaName({ type: type, marker: marker }),
    marker: marker,
  };
}

// What every generated section starts as: the part of it the score itself says. Its id,
// name and pause depend on the finished list rather than on the section alone, so they are
// left for the passes at the end of _normalizeSections to settle -- which is why no
// generator below bothers to make them up.
ChScore.prototype._newSection = function ({ type = 'section', marker = null,
  placement = 'inline', chordPositionRanges = [], lyricsText = null, lyricsAnnotated = null,
  lyricWords = null, partLyrics = null }) {
  return {
    sectionId: null,
    type: type,
    name: null,
    marker: marker,
    placement: placement,
    pauseAfter: false,
    chordPositionRanges: chordPositionRanges,
    lyricsText: lyricsText,
    lyricsAnnotated: lyricsAnnotated,
    // The same words as data -- where each one's syllables join, and the hyphens it
    // already carries. Null where the words were handed in rather than read off the
    // score's own syllables.
    lyricWords: lyricWords,
    // A two-part song's words for each part where every part sings at once ("[Verse 3a]",
    // "[Verse 3b]"), as { partId, lyricsText, lyricsAnnotated } in part order. lyricsText and
    // lyricsAnnotated above are the first part's.
    partLyrics: partLyrics,
  };
}

// Every chord position belongs to a section. Music a section stops short of -- accompaniment
// after the last sung note, or a gap between two sections -- is taken up by whatever ends
// where it begins. Where two sections end together (a two-part song) both take it up.
ChScore.prototype._fillSectionGaps = function (sections, numChordPositions) {
  const covered = new Array(numChordPositions).fill(false);
  const ranges = sections.flatMap(section => section.chordPositionRanges ?? [])
    .filter(range => range.start != null && range.end != null);
  for (const range of ranges) {
    for (let cp = Math.max(0, range.start); cp < Math.min(numChordPositions, range.end); cp++) {
      covered[cp] = true;
    }
  }

  // Walked left to right over the coverage as it was, so extending a range can't change
  // which run is looked at next
  let cp = 0;
  while (cp < numChordPositions) {
    if (covered[cp]) { cp += 1; continue; }
    let runEnd = cp;
    while (runEnd < numChordPositions && !covered[runEnd]) runEnd += 1;

    const endingHere = ranges.filter(range => range.end === cp);
    if (endingHere.length > 0) {
      for (const range of endingHere) range.end = runEnd;
    } else {
      // Nothing comes before it, so what follows takes it up instead
      for (const range of ranges.filter(range => range.start === runEnd)) range.start = cp;
    }
    cp = runEnd;
  }
}

// Whether a short pause follows each section, for the whole list at once. An introduction the
// score brackets is followed by one. Anything else pauses only where the next section starts
// the sheet over from its first chord position -- the traditional hymn shape, where nothing is
// written in to breathe in -- and only when the song ends on a note too short to breathe in.
ChScore.prototype._getPauseAfters = function (sections, hasIntroBrackets = null) {
  hasIntroBrackets ??= this._getIntroBrackets(this._scoreData.meiParsed).length > 0;
  const lastElement = this._scoreData.meiParsed.querySelector(
    `[ch-chord-position="${this._scoreData.numChordPositions - 1}"]:is(chord, note, rest)`);
  const songEndsOnShortSungNote = !!lastElement && !lastElement.matches('rest')
    && !!lastElement.querySelector('verse')
    && !(Number.parseInt(lastElement.getAttribute('dur')) < 4);

  return sections.map((section, index) => {
    if (section.type === 'introduction') return hasIntroBrackets;
    const nextSection = sections[index + 1];
    if (!nextSection || !songEndsOnShortSungNote) return false;
    return nextSection.chordPositionRanges[0]?.start === 0;
  });
}

// Write the score down as templates -- parts, sections and lyric line breaks, each in both
// forms -- whether or not the caller handed any in, and derived from what was actually built,
// so a supplied template comes back resolved against this engraving rather than echoed.
// Called once the sections and stanzas settle: 'Mb' needs the measure numbers the timemap
// walk fills in.
ChScore.prototype._reportTemplates = function () {
  const cp = 'chord-position';
  const mb = 'measure-beat';
  const supplied = this._suppliedTemplates;
  // Echoed so the reported template reproduces this reading when it is fed in again
  const forced = this._forcedSections ? ' /force' : '';
  this._scoreData.templates = {
    // Handed back untouched, in whichever form it was written: a caller who wants to know
    // what they asked for should not have to tell it apart from what the score answered
    partsTemplateInput: supplied.parts,
    partsTemplateCp: this._convertPartsToTemplate(this._scoreData.parts, cp),
    partsTemplateMb: this._convertPartsToTemplate(this._scoreData.parts, mb),
    sectionsTemplateInput: supplied.sections,
    sectionsTemplateCp: this._convertSectionsToTemplate(this._scoreData.sections, cp) + forced,
    sectionsTemplateMb: this._convertSectionsToTemplate(this._scoreData.sections, mb) + forced,
    // A function never asked (lyrics were provided) has no template to report
    lyricLinesTemplateInput: typeof supplied.lyricLines === 'function' ? null : supplied.lyricLines,
    lyricLinesTemplateCp: this._convertLyricLinesToTemplate(this._scoreData.lyricLineBreaks, cp),
    lyricLinesTemplateMb: this._convertLyricLinesToTemplate(this._scoreData.lyricLineBreaks, mb),
  };
}

// Build a sections list from a sections template string, the way _buildPartsFromTemplate
// builds parts from a parts template. Every piece but the section character is optional, and
// each range spells out only what differs from the defaults: the whole song, every staff,
// and every lyric line (or no lyric line, for the instrumental types). Null if a bound names
// a measure or chord position this score hasn't got: the template describes another engraving.
ChScore.prototype._buildSectionsFromTemplate = function (sectionsTemplate, staffNumbers, numChordPositions) {
  const normalizedSectionsTemplate = (
    sectionsTemplate.replace(new RegExp(CH_FORCE_FLAG, 'g'), '') // The flag, read in load()
    .replace(/\s/g, '') // Remove whitespace
    .replaceAll('Verse', 'V')
    .replaceAll('Chorus', 'C')
    .replaceAll('Bridge', 'B')
    .replaceAll('Introduction', 'I')
    .replaceAll('Interlude', 'N')
    .replaceAll('Section', 'S')
  );

  // A section is its character (defaulting to a plain section) plus any number of '(…)' ranges;
  // a range is 'start-end', '[staffNumbers]', and ':lyricLocation', each optional but
  // written in that order
  const sectionPattern = /^([A-Z]?)((?:\([^)]*\))*)$/;
  // A range bound is a position as any template writes one -- a chord position, or
  // `measure@beat` (see _parseTemplatePosition) -- so it is matched loosely and read there.
  // Either bound may be left out ('11@1-' runs to the end of the song, '-20' starts at its
  // beginning), which is how a range reaches an edge it cannot name a position for.
  const rangePattern = /^(?:([\w@.]*)-([\w@.]*))?(?:\[([^\]]*)\])?(?::(.*))?$/;

  // A bound as this score reads it: absent is the default, and one naming a measure or chord
  // position the score hasn't got is null
  const syllableIndex = () => this._templateSyllableIndex();
  const bound = (positionStr, fallback, lyricLineIds) => positionStr === undefined || positionStr === ''
    ? fallback
    : this._resolveTemplatePosition(positionStr, numChordPositions, { syllableIndex, lyricLineIds });

  const sections = [];
  for (const sectionTemplate of normalizedSectionsTemplate.split(';')) {
    if (!sectionTemplate) continue;
    const [, sectionChar, rangesStr] = sectionPattern.exec(sectionTemplate) ?? [];
    if (rangesStr === undefined) {
      console.warn(`Skipping unrecognized section in sections template: "${sectionTemplate}".`);
      continue;
    }
    if (sectionChar && !(sectionChar in CH_SECTION_CHAR_TO_TYPE)) {
      console.warn(`Unrecognized section character "${sectionChar}" in sections template; reading it as a plain section.`);
    }
    const type = CH_SECTION_CHAR_TO_TYPE[sectionChar] ?? 'section';

    // A section with no '(…)' at all covers the whole song, which is what an empty range
    // spells out anyway, so it reads as a single default range
    const rangeStrs = rangesStr.match(/\([^)]*\)/g)?.map(range => range.slice(1, -1)) ?? [''];
    const chordPositionRanges = [];
    let placement = null;
    for (const rangeStr of rangeStrs) {
      const [, startStr, endStr, staffNumbersStr, lyricLocation] = rangePattern.exec(rangeStr) ?? [];
      if (startStr === undefined && staffNumbersStr === undefined && lyricLocation === undefined && rangeStr !== '') {
        console.warn(`Skipping unrecognized chord position range in sections template: "(${rangeStr})".`);
        continue;
      }

      // Staves the caller didn't name aren't in the score, so they can't be part of the
      // section; naming none of the score's staves leaves the section on all of them
      let rangeStaffNumbers = staffNumbers;
      if (staffNumbersStr) {
        const named = staffNumbersStr.split(',')
          .map(staffNumber => Number.parseInt(staffNumber))
          .filter(staffNumber => staffNumbers.includes(staffNumber));
        if (named.length > 0) rangeStaffNumbers = named;
      }

      // null is every lyric line, as it is on a generated section; [] is none of them.
      // Placement follows what the location says: words written below the music put the
      // section below it, and 'none' is a section the score doesn't place at all.
      let lyricLineIds = CH_INSTRUMENTAL_SECTION_TYPES.includes(type) ? [] : null;
      if (lyricLocation === 'below') {
        lyricLineIds = [];
        placement ??= 'below';
      } else if (lyricLocation === 'none') {
        lyricLineIds = [];
      } else if (lyricLocation) {
        lyricLineIds = lyricLocation.split(',').filter(Boolean);
        placement ??= 'inline';
      }

      // A location standing on its own, with no chord positions and no staves under it, is
      // a section the score never plays -- a verse printed below the music. It has nowhere
      // to be, rather than being everywhere, so it contributes no range at all.
      if (startStr === undefined && staffNumbersStr === undefined
        && (lyricLocation === 'below' || lyricLocation === 'none')) {
        continue;
      }

      const start = bound(startStr, 0, lyricLineIds);
      const end = bound(endStr, numChordPositions, lyricLineIds);
      if (start === null || end === null) {
        console.warn(`Ignoring sections template: range "(${rangeStr})" names a position this score hasn't got.`);
        return null;
      }
      chordPositionRanges.push({
        start: start,
        end: end,
        staffNumbers: rangeStaffNumbers,
        lyricLineIds: lyricLineIds,
      });
    }

    sections.push(this._newSection({
      type: type,
      // Where nothing said otherwise, the ranges answer: a section with music of its own is
      // placed inline with it, and one with no music anywhere isn't placed in the score at all
      placement: placement ?? (chordPositionRanges.length > 0 ? 'inline' : 'none'),
      chordPositionRanges: chordPositionRanges,
    }));
  }

  // Identity and pause depend on the section's place in the finished list, so they're
  // answered once it exists
  const numbers = this._numberSections(sections.map(section => section.type));
  const pauseAfters = this._getPauseAfters(sections);
  for (const [index, section] of sections.entries()) {
    Object.assign(section, this._sectionIdentity(section.type, numbers[index]));
    section.pauseAfter = pauseAfters[index];
  }

  return sections;
}

// A range's bounds in the form the caller asked for. The end is exclusive, so a range running
// to the end of the song names a position past the last one, which has no measure of its own:
// the portable form writes that as nothing at all, since another engraving's count of chord
// positions is not this one's. The exact form keeps the number.
ChScore.prototype._writeTemplateRange = function (chordPositionRange, form) {
  const runsToEnd = chordPositionRange.end >= (this._scoreData.numChordPositions ?? Infinity);
  const end = !runsToEnd ? this._writeTemplatePosition(chordPositionRange.end, form)
    : (form === 'measure-beat' ? '' : String(chordPositionRange.end));
  return `${this._writeTemplatePosition(chordPositionRange.start, form)}-${end}`;
}

// Write a sections list back out as a sections template, the counterpart to
// _buildSectionsFromTemplate. Only what the defaults don't say is written, and "every staff"
// and "the whole song" come from the score rather than the sections.
ChScore.prototype._convertSectionsToTemplate = function (sections, form = 'chord-position') {
  const staffNumbers = this._scoreData.staffNumbers;
  const numChordPositions = this._scoreData.numChordPositions;
  const allStaffNumbers = staffNumbers.join(',');
  const sectionTemplates = [];
  for (const section of sections) {
    const sectionChar = CH_SECTION_TYPE_TO_CHAR[section.type] ?? 'U';

    // Where the words go is the section's, not the range's, so every range spells out the
    // same location; only a list of lyric lines can differ from one range to the next
    let sectionLyricLocation = null;
    if (section.placement === 'below') sectionLyricLocation = 'below';
    else if (section.placement === 'none') sectionLyricLocation = 'none';

    const rangeTemplates = [];
    for (const chordPositionRange of section.chordPositionRanges) {
      let rangeTemplate = '';
      // 'below' and 'none' standing alone mean a section with no music of its own, so a
      // section that has music spells its chord positions out even when they span the song
      if (chordPositionRange.start !== 0 || chordPositionRange.end !== numChordPositions
        || sectionLyricLocation !== null) {
        rangeTemplate += this._writeTemplateRange(chordPositionRange, form);
      }
      const rangeStaffNumbers = (chordPositionRange.staffNumbers ?? staffNumbers).join(',');
      if (rangeStaffNumbers !== allStaffNumbers) rangeTemplate += `[${rangeStaffNumbers}]`;

      let lyricLocation = sectionLyricLocation;
      if (lyricLocation === null) {
        const lyricLineIds = chordPositionRange.lyricLineIds;
        const isDefault = CH_INSTRUMENTAL_SECTION_TYPES.includes(section.type)
          ? (lyricLineIds != null && lyricLineIds.length === 0)
          : lyricLineIds == null;
        if (!isDefault) {
          lyricLocation = (lyricLineIds == null || lyricLineIds.length === 0)
            ? 'none' : lyricLineIds.join(',');
          // Same reason: a bare ':none' would read as a section with no music
          if (lyricLocation === 'none' && rangeTemplate === '') {
            rangeTemplate += this._writeTemplateRange(chordPositionRange, form);
          }
        }
      }
      if (lyricLocation !== null) rangeTemplate += `:${lyricLocation}`;
      rangeTemplates.push(`(${rangeTemplate})`);
    }

    // A section with no ranges of its own is one the score never plays -- a verse printed
    // below the music. An empty range would read as the whole song, so it writes its
    // location alone.
    if (rangeTemplates.length === 0 && sectionLyricLocation !== null) {
      rangeTemplates.push(`(:${sectionLyricLocation})`);
    }
    sectionTemplates.push(`${sectionChar}${rangeTemplates.join('')}`);
  }
  return sectionTemplates.join('; ');
}

ChScore.prototype._normalizeSections = function () {
  // Sections come from the caller, a sections template, or the score itself, and are then
  // finished the same way whichever it was. The numbered steps below say how; only the last
  // is skipped for the caller's own sections, which are theirs as written.

  // ---- 1. What the score says ----

  const hasPrebuiltSections = this._scoreData.sections.length > 0;
  this._scoreData.features.hasRepeatOrJump = !!this._scoreData.meiParsed.querySelector('repeatMark, coda, segno, ending, measure:is([left="rptstart"], [left="rptboth"], [right="rptend"], [right="rptboth"]), dir:is([type="coda"], [type="tocoda"], [type="segno"], [type="dalsegno"], [type="dacapo"], [type="fine"])')

  // How many verses to play through: the labels where a score numbers its verses, the
  // verses stacked on the notes where it doesn't. Kept out of _getInlineVerseNumbers, whose
  // other readers act on a larger count in ways this shouldn't trigger.
  const labelledVerseNumbers = this._getInlineVerseNumbers(this._scoreData.meiParsed);
  const melodyLyricElements = this._melodyLyricElementIndex();
  const stackedVerseLines = this._stackedVerseLines(melodyLyricElements);
  const verseNumbers = stackedVerseLines.length > labelledVerseNumbers.length
    ? stackedVerseLines : labelledVerseNumbers;
  const hasIntroBrackets = this._getIntroBrackets(this._scoreData.meiParsed).length > 0;
  // A forced template says how many playthroughs the song has: how many sections cover the
  // most-covered chord position, so a verse and its chorus divide one while two verses over
  // the same music are two. Built here rather than at step 2, because the expansion below
  // comes first and would otherwise be a pass short; kept so step 2 doesn't rebuild it.
  const numChordPositions = this._scoreData.numChordPositions;
  let forcedTemplateSections = null;
  let templatePasses = 0;
  if (!hasPrebuiltSections && this._forcedSections && this._suppliedTemplates.sections) {
    forcedTemplateSections = this._buildSectionsFromTemplate(
      this._suppliedTemplates.sections, this._scoreData.staffNumbers, numChordPositions) ?? [];
    const covers = new Array(numChordPositions).fill(0);
    for (const section of forcedTemplateSections) {
      if (section.type === 'introduction') continue;
      // Counted per section rather than per range, so a section replaying part of itself is
      // still one playthrough
      const covered = new Set();
      for (const range of section.chordPositionRanges ?? []) {
        for (let cp = Math.max(0, range.start ?? 0);
          cp < Math.min(numChordPositions, range.end ?? numChordPositions); cp++) covered.add(cp);
      }
      for (const cp of covered) covers[cp] += 1;
    }
    templatePasses = covers.reduce((most, count) => count > most ? count : most, 0);
  }

  const [hasComplexSections, hasInitialChorus, expansionIds] = this._updateExpansionElement(
    this._scoreData.meiParsed, Math.max(verseNumbers.length, templatePasses), hasIntroBrackets,
    this._scoreData.features.hasRepeatOrJump,
    { stackedLines: stackedVerseLines, numChordPositions: numChordPositions },
    melodyLyricElements);

  // ---- 2. Where the sections come from ----

  // Name a stanza's lyric elements with the section that took its words -- the link as the
  // stanza made it, rather than one re-derived from chord positions, which loses any stanza
  // whose range came out degenerate. A verse sung in several sections accumulates the ids.
  this._scoreData.stanzaNamedLyricElements = new Set();
  // Held rather than stamped on the spot: a section isn't named until the whole list is
  // known, so the id to write on its words isn't settled yet either. Keyed by the section
  // object, which doesn't change when its id is filled in.
  const lyricElementsBySection = new Map();
  const nameLyricElements = (section, lyricStanza) => {
    if (!lyricElementsBySection.has(section)) lyricElementsBySection.set(section, []);
    const named = lyricElementsBySection.get(section);
    for (const lyricElement of lyricStanza.lyricElements ?? []) {
      this._scoreData.stanzaNamedLyricElements.add(lyricElement);
      named.push(lyricElement);
    }
  };

  // Sections supplied by the caller win; otherwise build them from a template, if one was
  // given. Unlike parts, there is no derived template to fall back on -- a score with no
  // sections and no template is left to the automatic generation below. A template's
  // sections still get numbered and gap-filled below; only the caller's are left alone.
  let hasTemplateSections = false;
  if (!hasPrebuiltSections && this._suppliedTemplates.sections) {
    const templateSections = forcedTemplateSections ?? this._buildSectionsFromTemplate(
      this._suppliedTemplates.sections, this._scoreData.staffNumbers, numChordPositions) ?? [];
    this._scoreData.sections = templateSections;
    hasTemplateSections = templateSections.length > 0;
  }

  let introSection;
  let otherSections = [];
  let hasSimpleSections = false;
  // Use existing sections
  if (hasPrebuiltSections || hasTemplateSections) {
    introSection = this._scoreData.sections[0].type === 'introduction' ? this._scoreData.sections[0] : null;
    otherSections = introSection ? this._scoreData.sections.slice(1) : this._scoreData.sections;
  // Generate sections based on simple score structure
  } else {
    introSection = this._getIntroSectionFromBrackets(this._scoreData.meiParsed, this._scoreData.staffNumbers);
    if (!hasComplexSections) {
      otherSections = this._generateSectionsFromSimpleScore(verseNumbers, hasInitialChorus, melodyLyricElements);
      hasSimpleSections = true;
    }
  }

  // ---- 3. Lyric ranges, stanzas, and sections made from them ----

  // Get sequential lyric chord position ranges. Ranges that came from a section
  // carry its type, and the first one is marked as starting it, so the stanzas
  // built from them line up with the sections they came from.
  let lyricChordPositionRanges = this._getLyricChordPositionRanges(
    otherSections, melodyLyricElements);

  // Get annotated lyric stanzas. Where the singing starts once the introduction has been
  // played out, which is what the stanzas are numbered from.
  let firstLyricExpandedChordPosition = 0;
  for (const chordPositionRange of introSection?.chordPositionRanges ?? []) {
    firstLyricExpandedChordPosition += chordPositionRange.end - chordPositionRange.start;
  }
  const extract = (ranges) => {
    this._markSingleLineChordPositions(ranges, melodyLyricElements);
    return this._extractLyricStanzas(
      ranges, firstLyricExpandedChordPosition, melodyLyricElements);
  };
  let lyricStanzas = extract(lyricChordPositionRanges);

  // A refrain reads as a chorus until the words are cut into lines, so the sections are
  // generated again with its lyric line demoted and the verses carry it instead. Not for a
  // chorus the song opens with, which is a chorus and whose closing repeat would be lost
  // with it, and not against lyrics the caller handed in, which are already the answer.
  if (hasSimpleSections && !hasInitialChorus && !this._suppliedLyricsText) {
    const doubleBars = this._doubleBarChordPositions();
    const refrainLineNumbers = lyricStanzas
      .filter(stanza => stanza.type === 'chorus' && this._isRefrain(stanza, doubleBars))
      .flatMap(stanza => stanza.lyricLineIds)
      .map(lyricLineId => this._verseLineNumber(lyricLineId));
    if (refrainLineNumbers.length > 0) {
      otherSections = this._generateSectionsFromSimpleScore(
        verseNumbers, hasInitialChorus, melodyLyricElements, refrainLineNumbers);
      lyricChordPositionRanges = this._getLyricChordPositionRanges(
        otherSections, melodyLyricElements);
      lyricStanzas = extract(lyricChordPositionRanges);
    }
  }

  // Lyrics handed in say how the song divides, so their stanzas become the sections. The
  // generated ones are still made, because the walk needs a range per verse to reach every
  // stacked lyric line; they are dropped once the stanzas they produced exist.
  if (this._suppliedLyricsText && !hasPrebuiltSections && !hasTemplateSections) {
    otherSections = [];
  }

  // Generate sections based on lyric stanzas, falling back to a default section
  if (otherSections.length === 0) {
    if (lyricStanzas.length > 0) {
      // Each two-part melody part's staves
      const partStaves = this._scoreData.twoPartMelodyPartIds.map(partId => new Set(Object.values(
        this._scoreData.partsById[partId].chordPositionRefs).flatMap(ref => ref.staffNumbers ?? [])));
      // One section per stanza, each taking the stanza's words with it
      for (const lyricStanza of lyricStanzas) {
        // The staves the stanza's own verse is sung from, which is what its marker answers. A
        // two-part melody's parts sing a verse each before singing together (as the expansion
        // draws it), so verse N leaves the other parts' staves out until then.
        const singing = partStaves[(this._markerNumber(lyricStanza.marker) ?? 0) - 1];
        const stanzaStaffNumbers = this._stavesPlayingIn(lyricStanza.marker).filter(staffNumber => !singing
          || singing.has(staffNumber) || !partStaves.some(staves => staves.has(staffNumber)));
        otherSections.push(this._newSection({
          type: lyricStanza.type,
          marker: lyricStanza.marker,
          // Nothing of it is sung from the staff, so it can only be printed below the music
          placement: lyricStanza.chordPositionRanges.length === 0 ? 'below' : 'inline',
          chordPositionRanges: lyricStanza.chordPositionRanges.map(range => ({
            ...range, staffNumbers: stanzaStaffNumbers,
          })),
          lyricsText: lyricStanza.lyricsText,
          lyricsAnnotated: lyricStanza.lyricsAnnotated,
          lyricWords: lyricStanza.lyricWords ?? null,
          partLyrics: lyricStanza.partLyrics ?? null,
        }));
        nameLyricElements(otherSections.at(-1), lyricStanza);
      }
    } else {
      // Nothing to tell one passage from another: the whole of what is sung is one section
      otherSections = [this._newSection({
        chordPositionRanges: lyricChordPositionRanges.map(({ start, end }) => ({
          start: start,
          end: end,
          staffNumbers: this._scoreData.staffNumbers,
          lyricLineIds: null,
        })),
      })];
    }
  }

  // ---- 4. Give each section its words ----

  // Add annotated lyrics to sections
  let si = 0;
  for (let ls = 0; ls < lyricStanzas.length; ls++) {
    const lyricStanza = lyricStanzas[ls];
    const stanzaStart = lyricStanza.chordPositionRanges[0]?.start;
    // A stanza with no real range at all (e.g. text printed below the music, never
    // sung from the staff) has no position to match — searching for `undefined`
    // would coincidentally "match" another rangeless section already filled in an
    // earlier iteration (undefined === undefined), so skip straight to the
    // list-position fallback instead of searching.
    let pi = stanzaStart !== undefined ? si : otherSections.length;
    const startsHere = (index) => otherSections[index].chordPositionRanges[0]?.start === stanzaStart;
    // A section already carrying words isn't this stanza's. Several stanzas can start at the
    // same chord position, where one lyric line holds two stanzas in a row, so keep looking
    // for a section still empty.
    while (pi < otherSections.length && (!startsHere(pi) || otherSections[pi].lyricsAnnotated)) pi += 1;
    const foundByPosition = pi < otherSections.length;
    const section = foundByPosition ? otherSections[pi] : otherSections[ls];

    if (section?.type === lyricStanza.type && !section.lyricsAnnotated) {
      section.lyricsText = lyricStanza.lyricsText;
      section.lyricsAnnotated = lyricStanza.lyricsAnnotated;
      section.lyricWords = lyricStanza.lyricWords ?? null;
      section.partLyrics = lyricStanza.partLyrics ?? null;
      nameLyricElements(section, lyricStanza);
      if (foundByPosition) si = pi + 1;
    } else if (!section) {
      // A forced template has already said what the sections are, so a stanza pairing with
      // none of them is the engraving disagreeing. Passed over rather than broken out of, so
      // the stanzas after it still find their own sections.
      if (this._forcedSections) continue;
      // Not sung from the staff: a lyric line playback never reached, or a verse printed
      // under the music. It stays 'below' even when the stanza carries real chord positions
      // -- the full-score expansion replays what the sections describe and has no section
      // element for this one (see _sectionChordPositionRanges).
      otherSections.push(this._newSection({ ...lyricStanza, placement: 'below' }));
      nameLyricElements(otherSections.at(-1), lyricStanza);
    } else {
      // A section exists here but doesn't match (already annotated some other
      // way, or genuinely a different type) — sections were built by a path this
      // stanza list isn't in step with, so stop rather than guess; this is the
      // same bailout the original position-paired version used.
      break;
    }
  }

  // Add verses printed below the music (from <pgHead> or <pgFoot>) that aren't
  // sung from the staff. Example: "Redeemer of Israel" (1985 Hymns), where
  // verses 5 and 6 appear as text under the score.
  //
  // A below-music verse has no staff of its own to repeat the chorus, so it's added
  // back here, reusing the sung chorus's wording. Found by repeated text, not
  // `type === 'chorus'`: complex-sections songs skip the type detection that would set it.
  // Counted over the plain reading: the same chorus sung again carries different chord
  // positions in its markup, so the annotated one would spell each playthrough differently
  // and never find a repeat.
  const lyricsTextCounts = this._timesSungByText(otherSections);
  const referenceChorus = otherSections.find(section => lyricsTextCounts.get(section.lyricsText) > 1);
  // For comparing a below verse's own text -- which keeps the page's own line breaks --
  // against the sung chorus's normalized single line ("nearer-my-god-to-thee", where the
  // printed verse already ends with its own copy of the refrain). This is printed text
  // against sung text typeset by different hands, which is exactly what
  // _foldForMatching is for: it is HTML-aware (a block's `html` carries <em>/<strong>,
  // whose tag *names* are letters and would otherwise survive a letters-only fold) and
  // it drops the accents and verse-number digits the two sides spell differently.
  const foldWords = text => this._foldForMatching(text, 'remove');
  const foldedReferenceChorus = foldWords(referenceChorus?.lyricsText);

  const stanzaBlocks = this._stanzaTextBlocks();

  // What the staff already sings, folded, as two readings per section: the tune's words, and
  // the tune's words with the parts' woven in at the positions they sound. A page setting the
  // words for singers sets all of them -- "It Is Well with My Soul" in French prints the echo
  // its lower parts answer with -- and matching a block against the tune alone misses that.
  // Indexed only where there are printed blocks to match, which few scores have.
  const everyVoice = stanzaBlocks.length > 0
    ? this._everyVoiceByChordPosition(melodyLyricElements) : new Map();
  const withEchoes = (section) => {
    const pieces = [];
    let echoed = false;
    for (const range of section.chordPositionRanges ?? []) {
      const lines = new Set(range.lyricLineIds ?? []);
      for (let cp = range.start; cp < range.end; cp++) {
        for (const { lyricLineId, isMelody, text } of everyVoice.get(cp) ?? []) {
          // This section's own words, and whatever is sung under them
          if (isMelody && lines.size > 0 && !lines.has(lyricLineId)) continue;
          if (!isMelody) echoed = true;
          pieces.push(text);
        }
      }
    }
    return echoed ? foldWords(pieces.join(' ')) : null;
  };

  const sungWords = stanzaBlocks.length === 0 ? [] : otherSections
    .filter(section => section.placement !== 'below')
    .flatMap(section => [foldWords(section.lyricsText), withEchoes(section)])
    .filter(Boolean)
    // Longest first, so a stanza that opens with another's words doesn't consume it
    .sort((a, b) => b.length - a.length);
  // Whether a printed block is nothing but sung stanzas, back to back: one block can print
  // several of them, and not in the order they are sung. A block can also be part of one
  // sung section: a page printing its refrain on its own, where the staff sings it as the
  // end of a verse ("I Have Faith in the Lord Jesus Christ" in French).
  const alreadySung = (text) => {
    let rest = foldWords(text);
    if (!rest) return false;
    if (sungWords.some(words => words.includes(rest))) return true;
    while (rest) {
      const sung = sungWords.find(words => rest.startsWith(words));
      if (!sung) return false;
      rest = rest.slice(sung.length);
    }
    return true;
  };

  // Words already given as printed below the music (lyrics handed in name those verses too)
  const printedWords = new Set(otherSections
    .filter(section => section.placement === 'below' && section.lyricsText)
    .map(section => foldWords(section.lyricsText)));

  for (const block of stanzaBlocks) {
    const stanzaText = block.html;
    // A verse marker is 1 or 2 digits at the beginning of a line (skipping text in parentheses)
    const [, prefix, marker, lyrics] = /^([\s\S]*?)(?:^|\n)\s*(\d{1,2})\s*[.)]\s*([\s\S]*)$/.exec(stanzaText) ?? [];

    let printedLyrics;
    let sectionMarker = null;
    if (lyrics) {
      printedLyrics = prefix ? `${prefix.trim()}\n${lyrics}` : lyrics;
      sectionMarker = marker;

      // Skip lyric elements that are already sung from the staff. A section that claims the
      // verse but carries no words is a caller's own declaration of it (a sections template's
      // 'below', which says the words are printed rather than sung) -- these printed words
      // are the ones it was waiting for, so fill it in rather than adding a second copy.
      const declared = otherSections.find(section => this._cleanMarker(section.marker) === marker);
      if (declared) {
        if (!declared.lyricsText) {
          declared.lyricsText = printedLyrics;
          declared.lyricsAnnotated = printedLyrics;
        }
        continue;
      }
      // The verse it numbers may be sung from the staff without the score numbering it
      // there, which leaves nothing to match the marker against
      if (alreadySung(printedLyrics)) continue;
    } else {
      // No numeric marker — e.g. "Optional verse:" or a "(Child)"/"(Mother)" speaker
      // label introducing the verse instead of a number. The whole block is the verse;
      // with no marker to dedupe on, compare folded text against what's already sung
      // from the staff instead.
      printedLyrics = stanzaText;
      if (alreadySung(stanzaText) || printedWords.has(foldWords(stanzaText))) continue;
    }

    otherSections.push(this._newSection({
      type: 'verse',
      placement: 'below',
      marker: sectionMarker,
      lyricsText: printedLyrics,
      lyricsAnnotated: printedLyrics,
    }));

    // Some hymns print each verse below the music with its own copy of the refrain
    // already at the end (its "chorus" isn't a separate section at all, sung or
    // printed); don't add a second one on top of it.
    if (referenceChorus && !foldWords(printedLyrics).endsWith(foldedReferenceChorus)) {
      // Wordless: the pass below gives every below chorus the sung chorus's words, so the
      // rule lives in one place
      otherSections.push(this._newSection({ type: 'chorus', placement: 'below' }));
    }
  }

  // A below chorus is printed rather than sung, so it has no syllables of its own to mark --
  // the sung chorus's markers name chord positions this copy doesn't own -- and it says what
  // the sung chorus says. Covers the copies added beside a printed verse just above and the
  // ones a caller's template declared, which record where a section is, not what it says.
  // Left empty the section is dropped, and a song printing its last verses under the music
  // loses their choruses ("School Thy Feelings").
  if (referenceChorus) {
    for (const section of otherSections) {
      if (section.placement !== 'below' || section.type !== 'chorus' || section.lyricsText) continue;
      section.lyricsText = referenceChorus.lyricsText;
      section.lyricsAnnotated = referenceChorus.lyricsText;
    }
  }

  // A song with one stanza has nothing for a chorus to alternate with, so sung words with
  // nothing else said about them are a verse; only the type is settled here, the identity
  // pass below names it. Counted over printed stanzas as well as sung, and never applied to
  // sections a caller stated the types of.
  if (!hasPrebuiltSections && !hasTemplateSections
    && otherSections.length === 1 && otherSections[0].lyricsAnnotated) {
    otherSections[0].type = 'verse';
  }

  // ---- 5. Assemble and finish ----

  this._scoreData.sections = [];
  if (introSection) this._scoreData.sections.push(introSection);
  for (const otherSection of otherSections) this._scoreData.sections.push(otherSection);

  // Number and name every section by the shared rules, in one place, whichever path built
  // it -- verses count from 1 and carry that number as their marker, a chorus counts from 0
  // when the song opens with one, and the id and name follow from the type and the number.
  // Sections the caller supplied keep their own.
  if (!hasPrebuiltSections) {
    for (const section of this._scoreData.sections) section.type ||= 'section';

    // Nothing is sung anywhere in the score, so the verse the simple-score generator always
    // reaches for is a guess about words that aren't there: the passage is a plain section.
    // Set rather than defaulted, since that verse crowds out the default above. A template's
    // types are its own, and the instrumental types (introduction, interlude) already fit.
    if (!hasTemplateSections && !this._scoreData.features.hasLyrics) {
      for (const section of this._scoreData.sections) {
        if (!CH_INSTRUMENTAL_SECTION_TYPES.includes(section.type)) section.type = 'section';
      }
    }

    // Music before anyone sings is the introduction, wherever the sections came from. Asked of
    // the earliest position ANY lyric line sings, not of the first stanza: lines can begin at
    // different places, and an introduction must not be carved over one of them.
    if (!hasTemplateSections && !this._scoreData.sections.some(section => section.type === 'introduction')) {
      const sungChordPositions = [...melodyLyricElements.byChordPosition.keys()];
      const firstSungChordPosition = sungChordPositions.length > 0 ? Math.min(...sungChordPositions) : 0;
      if (firstSungChordPosition > 0) {
        // Nobody is singing yet, so every staff plays what is written for it -- a staff that
        // waits for a later verse is engraved as rests here and contributes nothing anyway.
        const introSectionFromChordPositions = this._getIntroSectionFromChordPositions(
          [[0, firstSungChordPosition]], this._scoreData.staffNumbers);
        if (introSectionFromChordPositions) {
          // The sections that were covering it hand that music over
          for (const section of this._scoreData.sections) {
            for (const chordPositionRange of section.chordPositionRanges ?? []) {
              if (chordPositionRange.start === 0 && chordPositionRange.end > firstSungChordPosition) {
                chordPositionRange.start = firstSungChordPosition;
              }
            }
          }
          this._scoreData.sections.unshift(introSectionFromChordPositions);
        }
      }
    }

    // A section opening partway through the first measure, with only rests in front of it,
    // starts at the measure instead -- an introduction bracketed from the second note of a
    // score that opens on a rest is still the introduction from the top.
    const firstMeasureEnd = this._scoreData.measures?.[1]?.firstChordPosition ?? 0;
    let firstSounding = Infinity;
    for (const element of this._scoreData.meiParsed.querySelectorAll(':is(note, chord)[ch-chord-position]')) {
      firstSounding = Math.min(firstSounding, Number.parseInt(element.getAttribute('ch-chord-position')));
    }
    for (const section of this._scoreData.sections) {
      const chordPositionRange = section.chordPositionRanges?.[0];
      if (!chordPositionRange || chordPositionRange.start === 0) continue;
      if (chordPositionRange.start >= firstMeasureEnd) continue;
      if (firstSounding < chordPositionRange.start) continue;
      chordPositionRange.start = 0;
    }

    // After the introduction above, which owns the music before the first word -- filling
    // gaps first would hand that music to whatever section happened to start next.
    // Before the pause rule below, which reads where a section ends.
    this._fillSectionGaps(this._scoreData.sections, this._scoreData.numChordPositions);
    // Before the numbering just below, so a verse it adds is named like the rest
    this._splitTwoPartFinalPass(lyricChordPositionRanges);
    // After the gap fill, which is what hands a section the trailing music in the first place,
    // and after the pass above, so a together pass it broke out is asked the same question.
    // Before the numbering, which is what names the interludes, and before the pause rule,
    // which reads where each section now ends.
    if (!hasTemplateSections) this._splitTrailingInterludes(this._scoreData.sections);
    const numbers = this._numberSections(this._scoreData.sections.map(section => section.type));
    const usedSectionIds = new Set();
    let previousVerseNumber = 0;
    for (const [index, section] of this._scoreData.sections.entries()) {
      // A number the score prints for itself ("5." under the music, where only some of the
      // verses are sung from the staff) is what that verse is called. A verse the score never
      // numbered follows the one before it, which is its ordinal until a printed number and
      // the count part company ("Mother, Tell Me the Story" sings its verses together as
      // well, and the verses printed under the music are 3 and 4, not 4 and 5).
      const printed = section.type === 'verse' ? this._cleanMarker(section.marker) : '';
      const number = /^\d+$/.test(printed) ? Number.parseInt(printed)
        : section.type === 'verse' ? previousVerseNumber + 1 : numbers[index];
      if (section.type === 'verse') previousVerseNumber = number;
      const identity = this._sectionIdentity(section.type, number);
      // Two sections can still land on one number (a verse sung twice). The name is the
      // score's to give, so the id is what gets made unique.
      if (usedSectionIds.has(identity.sectionId)) {
        let suffix = 2;
        while (usedSectionIds.has(`${identity.sectionId}-${suffix}`)) suffix += 1;
        identity.sectionId = `${identity.sectionId}-${suffix}`;
      }
      usedSectionIds.add(identity.sectionId);
      Object.assign(section, identity);
    }

    // And the pause, by the one rule as well: the paths that built these sections each
    // answered it their own way, or not at all
    const pauseAfters = this._getPauseAfters(this._scoreData.sections, hasIntroBrackets);
    for (const [index, section] of this._scoreData.sections.entries()) {
      section.pauseAfter = pauseAfters[index];
    }
  }

  // Now that the ids are settled, write them onto the words each section took
  for (const [section, lyricElements] of lyricElementsBySection) {
    for (const lyricElement of lyricElements) this._addSectionId(lyricElement, section.sectionId);
  }


  this._scoreData.sectionsById = {};
  for (const section of this._scoreData.sections) {
    this._scoreData.sectionsById[section.sectionId] = section;
  }

  this._reportTemplates();
}

// Music at the end of a section that nobody sings over is an interlude of its own: the measures
// between a chorus and the verse after it ("Follow the Prophet"), or the ones a verse rests
// through ("Were You There?"). It runs from where the last word stops sounding, and is broken
// off only when a whole measure long and a section with music of its own follows.
ChScore.prototype._splitTrailingInterludes = function (sections) {
  // Nothing is sung anywhere in the score, so every section is already the music itself
  if (!this._scoreData.features.hasLyrics) return;
  // Music after the last section with any is how the song ends, not a passage into anything
  let lastWithMusic = -1;
  for (let i = sections.length - 1; i >= 0; i--) {
    if ((sections[i].chordPositionRanges ?? []).length > 0) { lastWithMusic = i; break; }
  }
  if (lastWithMusic < 1) return;

  const chordPositions = this._scoreData.chordPositions ?? [];
  // Each chord position a word is sung on, and where that word stops sounding. Any lyric line on
  // any staff counts, including a refrain every verse joins in on ("For All the Saints" closes
  // each verse with an alleluia written on verse 1's line). A melisma sings through every note
  // its extender covers, so it is walked out rather than read off the one it is written on.
  const sungThroughQ = new Map();
  const sungThrough = (chordPosition, throughQ) => sungThroughQ.set(
    chordPosition, Math.max(sungThroughQ.get(chordPosition) ?? 0, throughQ));
  // Held syllables are tracked per voice rather than per staff: an extender belongs to the
  // line someone is singing, and a rest in the other voice on the same staff does not end it.
  const heldByVoice = new Map();
  for (const event of this._scoreData.meiParsed.querySelectorAll('staff :is(note, chord, rest)')) {
    if (event.parentElement.closest('chord')) continue;
    const voice = `${event.closest('staff').getAttribute('n')}/${event.closest('layer')?.getAttribute('n')}`;
    if (!heldByVoice.has(voice)) heldByVoice.set(voice, new Map());
    // Where each of this voice's lines sang the syllable its extender is still carrying
    const held = heldByVoice.get(voice);
    // Nobody sings through a rest, whatever the extender does after it
    if (event.matches('rest')) { held.clear(); continue; }
    const chordPosition = Number.parseInt(event.getAttribute('ch-chord-position'));
    if (Number.isNaN(chordPosition)) continue;
    // The last syllable with words, not the first: several can share a note where a language
    // elides them, and it is the last one's @con that says what follows. Help text isn't sung.
    const sylsByLine = new Map();
    for (const lyricElement of event.children) {
      if (!lyricElement.matches('verse:not([ch-help-text])')) continue;
      sylsByLine.set(lyricElement.getAttribute('n'), [...lyricElement.querySelectorAll(
        'syl:not(:empty):not([ch-help-text])')].at(-1) ?? null);
    }
    if (held.size === 0 && sylsByLine.size === 0) continue;

    const throughQ = chordPositions[chordPosition].startQ + (this._wholeNotesOf(event) ?? 0) * 4;
    // A held syllable sings through this note too, unless the line takes it back here -- with
    // the next syllable, or with the empty stub that closes the extender
    for (const [lineNumber, heldAt] of held) {
      if (sylsByLine.has(lineNumber)) held.delete(lineNumber);
      else sungThrough(heldAt, throughQ);
    }
    for (const [lineNumber, syl] of sylsByLine) {
      if (!syl) continue;
      sungThrough(chordPosition, throughQ);
      if (syl.getAttribute('con') === 'u') held.set(lineNumber, chordPosition);
    }
  }
  if (sungThroughQ.size === 0) return;

  const added = [];
  for (const [index, section] of sections.entries()) {
    if (index >= lastWithMusic) continue;
    const ranges = section.chordPositionRanges ?? [];
    if (ranges.length === 0) continue;
    // A section that is already the music itself has no words to trail off from, and its
    // ranges can cover music a verse sings elsewhere -- an introduction replayed under one
    if (CH_INSTRUMENTAL_SECTION_TYPES.includes(section.type)) continue;

    // Back from the section's end to the last word sung in it, in the order its ranges are
    // played, so a stretch running on over a range boundary is found whole
    let lastRange = -1;
    let lastSung = -1;
    for (let r = ranges.length - 1; r >= 0 && lastSung < 0; r--) {
      for (let cp = ranges[r].end - 1; cp >= ranges[r].start; cp--) {
        if (sungThroughQ.has(cp)) { lastRange = r; lastSung = cp; break; }
      }
    }
    // Nothing sung in it at all: the section is already the music itself
    if (lastSung < 0) continue;

    // The interlude opens where the last word stops sounding, which is not the next chord
    // position: the accompaniment goes on striking chords under a note still being held.
    // Music in a later range is somewhere else in the score, so the note is over by then.
    const stopsQ = sungThroughQ.get(lastSung);
    let splitIndex = -1;
    let start = -1;
    for (let cp = lastSung + 1; cp < ranges[lastRange].end; cp++) {
      if (chordPositions[cp].startQ >= stopsQ) { splitIndex = lastRange; start = cp; break; }
    }
    for (let r = lastRange + 1; splitIndex < 0 && r < ranges.length; r++) {
      if (ranges[r].end > ranges[r].start) { splitIndex = r; start = ranges[r].start; }
    }
    if (splitIndex < 0) continue;

    // A whole bar of it at least, measured in the time signature rather than in the measure as
    // engraved: the short bar a song with a pickup ends on is one note held, not a passage
    const [beats, beatUnit] = this._scoreData
      .measures[chordPositions[start].measureIndex]?.timeSignature ?? [];
    if (!beats || !beatUnit) continue;
    let playedQ = 0;
    for (let r = splitIndex; r < ranges.length; r++) {
      const from = r === splitIndex ? start : ranges[r].start;
      if (ranges[r].end > from) {
        playedQ += chordPositions[ranges[r].end - 1].endQ - chordPositions[from].startQ;
      }
    }
    if (playedQ < beats * (4 / beatUnit)) continue;

    // Nothing is sung over any of it, so no range it takes names a lyric line
    const kept = ranges.slice(0, splitIndex);
    if (ranges[splitIndex].start < start) kept.push({ ...ranges[splitIndex], end: start });
    const moved = ranges.slice(splitIndex).map(range => ({ ...range, lyricLineIds: [] }));
    moved[0].start = start;

    section.chordPositionRanges = kept;
    added.push({ after: section, ranges: moved });
  }

  for (const { after, ranges } of added) {
    sections.splice(sections.indexOf(after) + 1, 0, this._newSection({
      type: 'interlude', placement: after.placement, chordPositionRanges: ranges,
    }));
  }
}

// A two-part song sings verse 1, then verse 2, then both parts together. That third pass is a
// verse of its own even though it sings no words the other two haven't, and it needs a section
// of its own to be written down and handed back; left as a second range on verse 2 it reads as
// that verse being sung twice. Only the sections move -- the stanzas stay as they are, which
// is what keeps the third pass out of the lyrics.
ChScore.prototype._splitTwoPartFinalPass = function (lyricChordPositionRanges = []) {
  if (!this._scoreData.features?.hasTwoPartMelody) return;

  const sections = this._scoreData.sections;
  // Sung by everyone, so on every staff the verses use between them (a range naming none
  // already means every staff)
  const rangeStaves = sections.flatMap(section => (section.chordPositionRanges ?? []).map(range => range.staffNumbers));
  const everyStaff = rangeStaves.every(Boolean) ? [...new Set(rangeStaves.flat())].sort((a, b) => a - b) : undefined;
  const added = [];
  for (const section of sections) {
    const ranges = section.chordPositionRanges ?? [];
    if (ranges.length < 2) continue;
    const last = ranges.at(-1);
    // Inside an earlier range of its own section, and the last thing that section does: a
    // repeat carrying on into another range is a real second pass (see
    // _getLyricChordPositionRanges), not the two parts coming together at the end.
    if (!ranges.some((earlier, e) => e < ranges.length - 1
      && last.start >= earlier.start && last.end <= earlier.end)) continue;

    ranges.pop();
    // Sung by everyone, so it names every lyric line the parts sing between them
    const lyricLineIds = [...new Set(sections.flatMap(other =>
      (other.chordPositionRanges ?? []).flatMap(range => range.lyricLineIds ?? [])))].sort();
    added.push({ after: section, range: { ...last, lyricLineIds: lyricLineIds, staffNumbers: everyStaff } });
  }

  for (const { after, range } of added) {
    const section = this._newSection({
      type: after.type,
      placement: after.placement,
      chordPositionRanges: [range],
    });
    sections.splice(sections.indexOf(after) + 1, 0, section);
  }

  // The shapes below are alternatives, not both: a song whose together pass was found as a
  // repeated range is dealt with, and reading it a second way compounds anything the first
  // got wrong.
  if (added.length > 0) return;

  // The other shape the together pass takes: where it ends somewhere of its own -- a third
  // ending with words no other verse sings -- those words already give it a section, but only
  // over the ending, since the earlier verses' ranges swallowed the music it shares with them.
  // That shared stretch is prepended, naming every line again.
  //
  // A section with no type yet counts, since types are settled after this runs and this is the
  // passage the engraving says least about: "Love Is Spoken Here" prints "(3rd ending)" over
  // its closing words, which numbers nothing, so the stanza is left unclassified.
  const unclassified = (section) => !section.type || section.type === 'section';
  const verses = sections.filter(section =>
    (section.type === 'verse' || unclassified(section))
    && (section.chordPositionRanges?.length ?? 0) > 0);
  if (verses.length < 2) return;

  const firstRanges = verses.map(section => section.chordPositionRanges[0]);
  const linesSungInAll = [...new Set(firstRanges.flatMap(range => range.lyricLineIds ?? []))].sort();

  // Deriving the stanzas leaves neither shape to find: they come from the runs, which merge a
  // repeated body's passes into the one range spanning them, so no repeat is left to notice.
  // The passes are still in the ranges the lyric walk was handed, and a stretch played once
  // more often than there are verses to sing it is the parts singing them together -- which is
  // what makes the two paths agree on the same song.
  if (linesSungInAll.length > 1) {
    const playsByStretch = this._groupBy(lyricChordPositionRanges,
      range => `${range.start}-${range.end}`);
    for (const [stretch, plays] of playsByStretch) {
      if (plays.length !== verses.length + 1) continue;
      const [start, end] = stretch.split('-').map(Number);
      sections.push(this._newSection({
        type: verses.at(-1).type,
        placement: verses.at(-1).placement,
        chordPositionRanges: [{ ...firstRanges.at(-1), start: start, end: end,
          lyricLineIds: linesSungInAll, staffNumbers: everyStaff }],
      }));
      return;
    }
  }

  if (verses.length < 3) return;
  const last = firstRanges.at(-1);
  const earlier = firstRanges.slice(0, -1);
  // What the earlier verses have in common: one piece of music, sung by each part in turn
  const shared = {
    start: Math.min(...earlier.map(range => range.start)),
    end: Math.min(...earlier.map(range => range.end)),
  };
  const lyricLineIds = [...new Set(earlier.flatMap(range => range.lyricLineIds ?? []))].sort();
  // Only where the last verse begins past all of it, and the parts really are separate lines
  if (shared.start < shared.end && last.start >= shared.end && lyricLineIds.length > 1) {
    const together = verses.at(-1);
    together.chordPositionRanges.unshift({ ...last, ...shared, lyricLineIds: lyricLineIds, staffNumbers: everyStaff });
    // It is the verses before it sung at once, so it is one of them whatever the engraving
    // called it
    if (unclassified(together)) {
      together.type = verses.find(section => !unclassified(section))?.type ?? 'verse';
    }
  }
}

// `verses` describes what has to be sung, for the plist extension below:
// { stackedLines, numChordPositions }. Both are read off the score by the caller, so this
// stays a function of its arguments; left out, the extension simply doesn't apply.
// Which stretches of the song carry lyrics, and what each one belongs to. Answered three
// ways: off the sections where there are any, off the expansion where the score says how
// many times it is played through, and otherwise as the whole song in a single range.
ChScore.prototype._getLyricChordPositionRanges = function (otherSections, melodyLyricElements) {
  const lyricChordPositionRanges = [];
  // On a two-part song the parts sing a verse each and then sing them together, and that last
  // pass is a section of its own naming both lyric lines (see _splitTwoPartFinalPass). It is
  // music the score plays and words it does not add: both verses have been sung already, so it
  // belongs in the sections and not in the lyrics -- unless the lyrics give it each part's
  // words ("[Verse 3a]", "[Verse 3b]"; see _extractLyricStanzas).
  const hasTwoPartMelody = this._scoreData.features?.hasTwoPartMelody;
  const hasPartLyrics = hasTwoPartMelody && this._patterns.laterPartStanza.test(this._suppliedLyricsText ?? '');
  const twoPartFinalPass = (chordPositionRange) => hasTwoPartMelody && !hasPartLyrics
    && (chordPositionRange.lyricLineIds?.length ?? 0) > 1;

  const expansion = this._scoreData.meiParsed.querySelector('expansion[plist]');
  if (otherSections.length > 0) {
    for (const [sectionIndex, sectionInfo] of otherSections.entries()) {
      for (let cpr = 0; cpr < sectionInfo.chordPositionRanges.length; cpr++) {
        const chordPositionRange = sectionInfo.chordPositionRanges[cpr];
        if (twoPartFinalPass(chordPositionRange)) continue;
        lyricChordPositionRanges.push({
          start: chordPositionRange.start,
          end: chordPositionRange.end,
          sectionType: sectionInfo.type,
          // Which section, not just what type of one: a section whose ranges read different
          // lyric lines is still one stanza (a chorus with one line reworded for the last
          // verse), so the run must not break where the line changes inside it.
          sectionIndex: sectionIndex,
          lyricLineIds: chordPositionRange.lyricLineIds,
          startsSection: cpr === 0,
        });
      }
    }
  } else if (expansion) {
    const expansionSectionElementIds = expansion.getAttribute('plist').trim().split(' ').map(sid => sid.substring(1));
    // Separate repeated sections (choruses)
    const timesPlayed = new Map();
    const before = new Map();
    const after = new Map();
    expansionSectionElementIds.forEach((id, index) => {
      timesPlayed.set(id, (timesPlayed.get(id) ?? 0) + 1);
      this._addToSetMap(before, id, expansionSectionElementIds[index - 1] ?? null);
      this._addToSetMap(after, id, expansionSectionElementIds[index + 1] ?? null);
    });
    const elementOf = (id) => this._scoreData.meiParsed.querySelector(`[*|id="${id}"]`);
    // Unless it is only ever played straight after one section that is only ever followed by it,
    // and carries more than one verse's words: then it is those verses carrying on ("Mother, Tell
    // Me the Story" repeats both halves of each verse together), not a chorus coming round
    const continuesPrevious = (id) => {
      const [previous] = before.get(id);
      return before.get(id).size === 1 && previous !== null && previous !== id
        && after.get(previous).size === 1
        && (melodyLyricElements?.linesBySection.get(elementOf(id))?.size ?? 0) > 1;
    };
    for (const expansionSectionElementId of expansionSectionElementIds) {
      const sectionElement = elementOf(expansionSectionElementId);
      const sectionElementChordPositions = sectionElement.getAttribute('ch-chord-position').trim().split(' ').map(cp => Number.parseInt(cp));
      const continues = continuesPrevious(expansionSectionElementId);
      lyricChordPositionRanges.push({
        start: sectionElementChordPositions[0],
        end: sectionElementChordPositions.at(-1) + 1,
        startsRepeatedSection: timesPlayed.get(expansionSectionElementId) > 1 && !continues,
        continuesRepeatedSection: continues,
      });
    }
  } else {
    lyricChordPositionRanges.push({ start: 0, end: this._scoreData.numChordPositions });
  }
  return lyricChordPositionRanges;
}

ChScore.prototype._updateExpansionElement = function (meiParsed, numVerses, hasIntroBrackets, hasRepeatOrJump, lyricElements = {}, melodyLyricElements = null) {
  // Check for complex sections and update expansion map
  // TODO: If expansion map doesn't exist, add it
  let hasComplexSections = false;
  let hasInitialChorus = false;
  let expansionIds = [];
  const measures = Array.from(meiParsed.querySelectorAll('measure'));
  const expansion = meiParsed.querySelector('expansion');
  if (expansion && numVerses > 0) {
    expansionIds = expansion.getAttribute('plist').split(' ');

    // Reset expansions for simple songs (verse, verse-chorus, or chorus-verse-chorus), if they are present. We will build them ourselves, accounting for inputs that may have changed the verse count (injected syllables, custom sectionsTemplates or partsTemplates).
    const originalExpansionIds = expansionIds;
    if (!hasRepeatOrJump && expansionIds.length > 1 && expansionIds.every(id => id === expansionIds[0])) {
      expansionIds = [expansionIds[0]];
    } else if (expansionIds.length >= 5 && expansionIds.length % 2 === 1 && expansionIds[0] !== expansionIds[1]
        && expansionIds.every((id, i) => id === expansionIds[i % 2])) {
      expansionIds = expansionIds.slice(0, 3);
    }

    // Simple song with verses or verses and choruses (verse; verse-chorus)
    // Examples: "The Spirit of God" (1985 Hymns), "Redeemer of Israel" (1985 Hymns)
    if (expansionIds.length === 1) {
      expansion.setAttribute('plist', Array(numVerses).fill(expansionIds[0]).join(' '));
      const sectionElement = meiParsed.querySelector(`[*|id="${expansionIds[0].substring(1)}"]`);
      sectionElement.setAttribute('type', 'verse');

    // Simple song with initial chorus, then verses and choruses (chorus-verse-chorus)
    // Examples: "All Things Bright and Beautiful" (1989 CSB); "He Is Born, the Divine Christ Child" (HHC); "Go Tell It on the Mountain" (HHC)
    } else if (expansionIds.length === 2 || (expansionIds.length === 3 && expansionIds[0] === expansionIds[2])) {
      const firstSectionElement = meiParsed.querySelector(`[*|id="${expansionIds[0].substring(1)}"]`);
      const firstSectionMeasures = Array.from(firstSectionElement.querySelectorAll('measure'));
      const secondSectionElement = meiParsed.querySelector(`[*|id="${expansionIds[1].substring(1)}"]`);
      const secondSectionMeasures = Array.from(secondSectionElement.querySelectorAll('measure'));
      // An initial chorus is sung between the verses, so it takes more than one to interleave
      // with; with a single verse the rewrite below only reproduces Verovio's own plist. The
      // replay is a jump there ("D.C. al fine" in "I Believe in Being Honest", 1989 CSB), and
      // leaving it complex is what keeps the plist rather than a one-section simple score.
      if (numVerses > 1 &&
          firstSectionMeasures.at(-1).getAttribute('right') === 'end' &&
          secondSectionMeasures.at(-1).getAttribute('right') === 'dbl') {
        firstSectionElement.setAttribute('type', 'chorus');
        secondSectionElement.setAttribute('type', 'verse');
        hasInitialChorus = true;
        const repeatedSection = Array(numVerses).fill([expansionIds[0], expansionIds[1]]).flat();
        expansion.setAttribute('plist', [...repeatedSection, expansionIds[0]].join(' '));
      } else {
        hasComplexSections = true;
        expansionIds = originalExpansionIds;
      }
    } else {
      hasComplexSections = true;
    }

    // Check for pre-expanded introduction
    // Example: Families Can Be Together Forever (1985 Hymns); I Will Walk with Jesus (HHC)
    if (expansionIds.length > 1 && !hasIntroBrackets) {
      const firstSection = meiParsed.querySelector(`[*|id="${expansionIds[0].substring(1)}"]`);
      const secondSection = meiParsed.querySelector(`[*|id="${expansionIds[1].substring(1)}"]`);
      if (!firstSection.querySelector('verse') && secondSection.querySelector('measure').getAttribute('left') === 'rptstart') {
        firstSection.setAttribute('type', 'introduction');
      }
    }

    expansion.setAttribute('type', hasComplexSections ? 'complex' : hasInitialChorus ? 'chorus-verse-chorus' : 'verse-chorus');

    // Patch expansion plist IDs to handle "to Coda" better. Example: Teacher, Do You Love Me (Children’s Songbook)
    // TODO: See if this can be fixed in Verovio, which generated the original expansion plist
    const toCodaChordPosition = Number.parseInt(
      meiParsed.querySelector('dir[type="tocoda"]')?.getAttribute('ch-chord-position'));
    if (expansionIds.length > 2 && !Number.isNaN(toCodaChordPosition)) {
      const span = (ref) => {
        const chordPositions = meiParsed.querySelector(`[*|id="${ref.substring(1)}"]`)
          ?.getAttribute('ch-chord-position')?.trim().split(' ') ?? [];
        return [Number.parseInt(chordPositions[0]), Number.parseInt(chordPositions.at(-1))];
      };
      let cut = expansionIds.length - 1;
      if (span(expansionIds[cut])[0] > toCodaChordPosition) {
        while (cut > 1 && span(expansionIds[cut - 1])[0] > toCodaChordPosition) cut -= 1;
        const [markSectionStart, markSectionEnd] = span(expansionIds[cut - 1]);
        if (markSectionStart <= toCodaChordPosition && toCodaChordPosition <= markSectionEnd) {
          expansionIds = [...expansionIds.slice(0, cut - 1), expansionIds.at(-1)];
          expansion.setAttribute('plist', expansionIds.join(' '));
        }
      }
    }
  } else if (
    hasRepeatOrJump
    || measures.at(-1).getAttribute('right') !== 'end' // Last measure isn't end of song
    || meiParsed.querySelectorAll('measure[right="end"]').length > 1 // Multiple end barlines (ex: For All the Saints, 1985 Hymns)
    || !measures[0].querySelector('verse') // No lyrics in first measure (ex: Families Can Be Together Forever, 1985 Hymns)
    || numVerses === 0 // Nothing says how many times to play the sections
  ) {
    hasComplexSections = true;
  }

  // A complex score keeps the playthrough count Verovio read out of the barlines, which is
  // the repeat's, not the verses'. Done last, so the plist the trims above produced is what
  // gets repeated.
  if (hasComplexSections && expansion && expansionIds.length > 0) {
    const extendedIds = this._extendPlistForVerses(meiParsed, expansionIds,
      lyricElements.stackedLines ?? [], lyricElements.numChordPositions ?? 0, melodyLyricElements);
    // The same array back means nothing to repeat, and the plist is left as it was
    if (extendedIds !== expansionIds) {
      expansionIds = extendedIds;
      expansion.setAttribute('plist', expansionIds.join(' '));
    }
  }

  return [hasComplexSections, hasInitialChorus, expansionIds];
}

// Play the music once per verse, where Verovio read fewer playthroughs than there are
// verses. _verseSoundingAt picks the verse by visit count, so a verse whose line number is
// never reached is never sung. Returns the plist unchanged unless that has happened.
ChScore.prototype._extendPlistForVerses = function (meiParsed, expansionIds, stackedLines, numChordPositions, melodyLyricElements = null) {
  if (stackedLines.length < 2 || expansionIds.length === 0) return expansionIds;
  // How many times to play: the highest line number, not how many lines are stacked.
  // _verseSoundingAt sings the line whose number equals the visit count, and stacked lines are
  // numbered from 1 (_normalizeLyricLineNumbers), so a gap in the stack is still a pass.
  const target = stackedLines.at(-1);

  // Memoized: expansionIds commonly repeats the same ref once per playthrough, and each
  // lookup below re-derives a section's stacked lines from it.
  const sectionByRef = new Map();
  const sectionOf = ref => {
    if (!sectionByRef.has(ref)) sectionByRef.set(ref, meiParsed.querySelector(`[*|id="${ref.substring(1)}"]`));
    return sectionByRef.get(ref);
  };
  // The melody's lines only: a section element's own verses include the harmony parts', which
  // reads a single-line chorus as verse-carrying music. The index is keyed on
  // _scoreData.meiParsed, so another document would quietly answer "no lines" for every section.
  if (meiParsed !== this._scoreData.meiParsed) {
    throw new Error('_extendPlistForVerses was given a document other than _scoreData.meiParsed');
  }
  // The melody lyric line numbers a section or ending element carries, sorted. The index is
  // resolved on first use, so a caller that never reaches this doesn't pay to build one.
  let melodyIndex = melodyLyricElements;
  const sungLinesOf = (element) => {
    melodyIndex ??= this._melodyLyricElementIndex();
    const lines = element ? melodyIndex.linesBySection.get(element) : null;
    return new Set(lines ? [...lines].sort((a, b) => a - b) : []);
  };

  // A section played k times gives its chord positions visits 1..k, and a stacked verse is
  // sung on the visit its own line number names -- so it has to come round as many times as
  // its highest line. A one-line section sings it whenever reached, so it isn't asked.
  const timesPlayed = {};
  for (const ref of expansionIds) timesPlayed[ref] = (timesPlayed[ref] ?? 0) + 1;
  const isEnding = ref => sectionOf(ref)?.localName === 'ending';
  const stackedLinesByRef = new Map();
  const stackedLinesOf = (ref) => {
    if (!stackedLinesByRef.has(ref)) {
      const lines = sungLinesOf(sectionOf(ref));
      stackedLinesByRef.set(ref, stackedLines.filter(line => lines.has(line)));
    }
    return stackedLinesByRef.get(ref);
  };
  // Only the body of the verse is asked: an ending is a few notes closing one pass, and a
  // shared "1, 2" ending carries two lines without being played twice
  const carriesVerses = ref => !isEnding(ref) && stackedLinesOf(ref).length > 1;
  // How often a section must come round to sing all its lines: its highest, since each is sung
  // on the visit its number names
  const passesNeeded = (ref) => stackedLinesOf(ref).at(-1);
  const isUnderPlayed = ref => carriesVerses(ref) && passesNeeded(ref) > timesPlayed[ref];
  if (!expansionIds.some(isUnderPlayed)) return expansionIds;

  // Refuse where visit-counted passes can't describe the answer: a plist covering only part
  // of the score, or an ending Verovio left out of it.
  const coveredChordPositions = new Set();
  for (const ref of new Set(expansionIds)) {
    for (const cp of (sectionOf(ref)?.getAttribute('ch-chord-position') ?? '').trim().split(' ')) {
      if (cp) coveredChordPositions.add(cp);
    }
  }
  if (coveredChordPositions.size < numChordPositions) return expansionIds;
  const endingElements = [...meiParsed.querySelectorAll('ending')];
  const playedIds = new Set(expansionIds.map(ref => ref.substring(1)));
  if (endingElements.some(ending => !playedIds.has(ending.getAttribute('xml:id')))) return expansionIds;

  // Split into the run of sections each verse is sung over. A rendition starts wherever
  // the music carrying the stacked verses comes round again.
  const firstBody = expansionIds.findIndex(carriesVerses);
  if (firstBody === -1) return expansionIds;
  const prefix = expansionIds.slice(0, firstBody);
  const renditions = [];
  for (const ref of expansionIds.slice(firstBody)) {
    if (carriesVerses(ref) || renditions.length === 0) renditions.push([]);
    renditions.at(-1).push(ref);
  }
  if (renditions.length >= target) return expansionIds;

  // One rendition means the repeats inside it are the music's own, not one per verse. Play it
  // through once per verse, endings and all -- substituting an ending by verse would break
  // the repeat it actually closes.
  if (renditions.length === 1) {
    const rendition = renditions[0];
    const repeated = [...prefix];
    for (let pass = 0; pass < target; pass++) repeated.push(...rendition);
    return repeated;
  }

  // Which ending closes each verse, computed once rather than re-scanning every ending per
  // pass. Read from the lyric lines the ending carries rather than @n, which Verovio spells
  // "1", "1, 2" and nothing at all for the same construct.
  const refForPass = new Map();
  for (const ending of endingElements) {
    const lines = sungLinesOf(ending);
    const ref = `#${ending.getAttribute('xml:id')}`;
    const passNumbers = lines.size > 0 ? lines : [this._markerNumber(ending.getAttribute('n'))];
    for (const passNumber of passNumbers) {
      if (!refForPass.has(passNumber)) refForPass.set(passNumber, ref);
    }
  }
  const extended = [...prefix];
  for (let passNumber = 1; passNumber < target; passNumber++) {
    const rendition = renditions[Math.min(passNumber - 1, renditions.length - 2)];
    for (const ref of rendition) {
      extended.push(isEnding(ref) ? (refForPass.get(passNumber) ?? ref) : ref);
    }
  }
  extended.push(...renditions.at(-1));
  return extended;
}

// Get piano introduction brackets in a document, as { start, end } pairs with the element, chord position, tstamp and measure number. Incomplete bracket pairs are dropped, for example, in "The Lord's My Shepherd" (HHC).
ChScore.prototype._getIntroBrackets = function (meiParsed) {
  const introBrackets = [];
  let openBracket = null;
  for (const element of meiParsed.querySelectorAll('[ch-intro-bracket]')) {
    const bracket = {
      element: element,
      chordPosition: Number.parseInt(element.getAttribute('ch-chord-position')),
      tstamp: Number.parseFloat(element.getAttribute('tstamp')),
      // The element, not its @n: a measure written in more than one sub-measure gives them all
      // the same @n, so only the id says which one the bracket is in
      subMeasureId: element.closest('measure')?.getAttribute('xml:id') ?? null,
    };
    if (element.getAttribute('ch-intro-bracket') === 'start') {
      openBracket = bracket;
    } else if (openBracket) {
      introBrackets.push({ start: openBracket, end: bracket });
      openBracket = null;
    }
  }
  return introBrackets;
}

ChScore.prototype._getIntroSectionFromBrackets = function (meiParsed, staffNumbers) {
  // A bracket is printed on the staff the introduction is played from, so it plays on that
  // staff and the ones below it -- one on the piano's top staff means the voices above sit it
  // out. Each bracket answers for its own range: the two in "True to the Faith" sit on
  // different staves, the first over the whole texture and the second over the piano alone.
  const introChordPositionRanges = this._getIntroBrackets(meiParsed).map(introBracket => {
    const staff = Number.parseInt(introBracket.start.element.getAttribute('staff'));
    const played = staffNumbers.filter(staffNumber => staffNumber >= staff);
    return [introBracket.start.chordPosition, introBracket.end.chordPosition,
      played.length > 0 ? played : staffNumbers];
  });
  return this._getIntroSectionFromChordPositions(introChordPositionRanges, staffNumbers);
}

ChScore.prototype._getIntroSectionFromChordPositions = function (introChordPositionRanges, staffNumbers) {
  let introSection;
  const chordPositionRanges = [];
  for (const [start, end, rangeStaffNumbers] of introChordPositionRanges) {
    chordPositionRanges.push({
      start: start,
      end: end,
      staffNumbers: rangeStaffNumbers ?? staffNumbers,
      lyricLineIds: [],
    });
  }
  if (chordPositionRanges.length > 0) {
    introSection = this._newSection({
      type: 'introduction', chordPositionRanges: chordPositionRanges });
  }
  return introSection;
}

// The chord positions an engraver writes a double bar at, where one passage ends and
// another begins. Its presence keeps a passage a chorus; its absence says nothing, since
// most scores here separate a chorus with nothing at all.
ChScore.prototype._doubleBarChordPositions = function () {
  const chordPositions = new Set();
  const measures = Array.from(this._scoreData.meiParsed.querySelectorAll('measure'));
  measures.forEach((measure, index) => {
    const first = measure.querySelector('[ch-chord-position]')?.getAttribute('ch-chord-position');
    if (first == null) return;
    // Either side of the same break: a double bar can be written as this measure's left
    // barline or as the previous measure's right one
    if (measure.getAttribute('left') === 'dbl' || measures[index - 1]?.getAttribute('right') === 'dbl') {
      chordPositions.add(Number.parseInt(first));
    }
  });
  return chordPositions;
}

// Whether a chorus stanza is really the end of the verse before it -- the words the verse
// ends on, engraved once because every verse ends the same way. One line only: at two a
// chorus and a verse ending are the same shape, and a passage that long stands on its own.
ChScore.prototype._isRefrain = function (stanza, doubleBarChordPositions) {
  if (!stanza.lyricsText || stanza.lyricsText.includes('\n')) return false;
  // A double bar is the engraving saying the passage ends here, which settles it
  return !doubleBarChordPositions.has(stanza.chordPositionRanges[0]?.start);
}

// How often each passage's words are sung, which is what tells a chorus from a verse.
// Takes stanzas or sections -- anything carrying `lyricsText`.
ChScore.prototype._timesSungByText = function (stanzas) {
  const timesSung = new Map();
  for (const stanza of stanzas) {
    if (!stanza.lyricsText) continue;
    timesSung.set(stanza.lyricsText, (timesSung.get(stanza.lyricsText) ?? 0) + 1);
  }
  return timesSung;
}

ChScore.prototype._generateSectionsFromSimpleScore = function (verseNumbers, hasInitialChorus, melodyLyricElements = this._melodyLyricElementIndex(), knownRefrainLineNumbers = []) {
  const meiParsed = this._scoreData.meiParsed;
  const sections = [];

  // Get chorus ranges and line numbers from melody lyrics
  const chorusCpRanges = [];
  const chorusLineNumbers = new Set();
  // A refrain the verse sings itself, on a lyric line of its own -- every verse reads it.
  // Seeded with the lines the caller has already found to be refrains rather than choruses.
  const refrainLineNumbers = new Set(knownRefrainLineNumbers);
  if (meiParsed.querySelector('verse:not([n="1"])')) {
    // A chorus range snaps to the start or end of the song when only notes without
    // lyrics separate it from there — a verse can end in the last measure with a few
    // piano notes after it. Asking whether anything sung lies in between says what a
    // distance in chord positions only approximates, and can never swallow a syllable.
    const hasLyrics = (chordPosition) => String(chordPosition) in lineNumbersByCp;
    const nothingSungBefore = (chordPosition) => {
      for (let cp = 0; cp < chordPosition; cp++) if (hasLyrics(cp)) return false;
      return true;
    };
    const nothingSungAfter = (chordPosition) => {
      for (let cp = chordPosition + 1; cp < this._scoreData.numChordPositions; cp++) {
        if (hasLyrics(cp)) return false;
      }
      return true;
    };
    const lyricGaps = [[]];
    const lineNumbersByCp = {};
    const lyricElementsByCp = {};
    // Through the shared index, so chorus detection counts the same verses extraction does
    for (const chordPosition of melodyLyricElements.byChordPosition.keys()) {
      const lyricElements = this._stackedLyricElementsAt(chordPosition, melodyLyricElements);
      lineNumbersByCp[chordPosition] = lyricElements
        .map(lyricElement => this._verseLineNumber(lyricElement.getAttribute('ch-lyric-line-id')));
      lyricElementsByCp[chordPosition] = lyricElements;
    }
    // Runs of words every verse sings: labelled so by the engraving or by
    // _normalizeLyricLineNumbers, or in a section the expansion found to be the chorus the
    // song opens with ("All Things Bright and Beautiful")
    const chorusSectionChordPositions = new Set(Array.from(meiParsed.querySelectorAll('section[type="chorus"]'))
      .flatMap(section => section.getAttribute('ch-chord-position')?.trim().split(/\s+/) ?? []));
    for (const [chordPosition, lyricElements] of Object.entries(lyricElementsByCp)) {
      const shared = lyricElements.length > 0
        && (lyricElements.every(lyricElement => lyricElement.getAttribute('label') === 'chorus')
          || chorusSectionChordPositions.has(chordPosition));
      if (shared) {
        lyricGaps.at(-1).push(chordPosition);
      } else {
        lyricGaps.push([]);
      }
    }
    const chorusGaps = lyricGaps.filter(lyricGap =>
      this._isSharedRun(lyricGap.length, lyricElementsByCp[lyricGap[0]]?.[0])
      && !lineNumbersByCp[lyricGap[0]].some(lineNumber => refrainLineNumbers.has(lineNumber)));
    // A chorus is sung once where the verse is sung once, so shared words the verse sings its
    // way through are the verse's own refrain, and none of them is a chorus
    const isVerseRefrain = chorusGaps.some(lyricGap => this._isWithinVerse(
      Number.parseInt(lyricGap[0]), Number.parseInt(lyricGap.at(-1)), melodyLyricElements));

    // Save the line numbers -- as the chorus's, or as a refrain every verse sings
    const lineNumberTarget = isVerseRefrain ? refrainLineNumbers : chorusLineNumbers;
    for (const lyricGap of chorusGaps) {
      for (const chordPosition of lyricGap) {
        for (const lineNumber of lineNumbersByCp[chordPosition]) lineNumberTarget.add(lineNumber);
      }
    }

    // A refrain the verses carry has no chorus ranges of its own
    if (!isVerseRefrain) {
      for (const lyricGap of chorusGaps) {
        // Handle notes without lyrics at the beginning or end of the song
        if (nothingSungBefore(Number.parseInt(lyricGap[0]))) {
          lyricGap[0] = '0';
        }
        if (nothingSungAfter(Number.parseInt(lyricGap.at(-1)))) {
          lyricGap[lyricGap.length - 1] = String(this._scoreData.numChordPositions - 1);
        }
        // Save chorus chord position ranges
        const start = Number.parseInt(lyricGap[0]);
        const end = Number.parseInt(lyricGap.at(-1)) + 1;
        chorusCpRanges.push(Array.from({length: end - start}, (_, i) => start + i));
      }
    }
  }

  // Get line numbers from secondary lyrics
  const additionalSecondaryLyricLineNumbers = new Set();
  const chorusChordPositions = new Set(chorusCpRanges.flat());
  for (const lyric of meiParsed.querySelectorAll('verse[ch-secondary]:not([ch-help-text])')) {
    const lineNumber = this._verseLineNumber(lyric.getAttribute('ch-lyric-line-id'));
    if (chorusChordPositions.has(Number.parseInt(lyric.closest('note, chord').getAttribute('ch-chord-position')))) {
      chorusLineNumbers.add(lineNumber);
    } else if (!verseNumbers.includes(lineNumber)) {
      additionalSecondaryLyricLineNumbers.add(lineNumber);
    }
  }

  // Where an instruction claimed a lyric line for one pass ("(4th verse)"), so the section
  // that pass sings can name the line itself rather than leaving it to be found again
  const claims = new Map();
  for (const lyricElement of meiParsed.querySelectorAll('verse[ch-pass][ch-lyric-line-id]')) {
    const pass = Number.parseInt(lyricElement.getAttribute('ch-pass'));
    const chordPosition = Number.parseInt(
      lyricElement.closest('note, chord')?.getAttribute('ch-chord-position'));
    if (Number.isNaN(pass) || Number.isNaN(chordPosition)) continue;
    const claim = claims.get(pass)
      ?? { lineNumber: this._verseLineNumber(lyricElement.getAttribute('ch-lyric-line-id')), start: chordPosition, end: chordPosition + 1 };
    claim.start = Math.min(claim.start, chordPosition);
    claim.end = Math.max(claim.end, chordPosition + 1);
    claims.set(pass, claim);
  }

  // One lyric line can lay out several printed verses, each opened by its own marker ("1. ...
  // 2. ..." in "Whenever I Think about Pioneers"), and each is a verse section. Only a label
  // that opens a verse nowhere else cuts the line: a line's own opening label names the line
  // ("All Things Bright and Beautiful"), and a repeated one is a pickup labelled again where
  // the verse really starts ("Were You There?").
  const labelled = [];
  const timesMarked = new Map();
  for (const lyricElement of meiParsed.querySelectorAll('verse[ch-lyric-line-id]:has(label)')) {
    const lineNumber = this._verseLineNumber(lyricElement.getAttribute('ch-lyric-line-id'));
    const marker = this._verseLabelNumber(lyricElement);
    const chordPosition = Number.parseInt(
      lyricElement.closest('note, chord')?.getAttribute('ch-chord-position'));
    if (marker == null || Number.isNaN(lineNumber) || Number.isNaN(chordPosition)) continue;
    labelled.push({ lineNumber: lineNumber, chordPosition: chordPosition, marker: marker });
    timesMarked.set(marker, (timesMarked.get(marker) ?? 0) + 1);
  }
  // Sorted here, so a line's first marker is the one that opens it
  const markersByLine = this._groupBy(labelled, marker => marker.lineNumber);
  for (const markers of markersByLine.values()) markers.sort((a, b) => a.chordPosition - b.chordPosition);

  // The lyric lines carried by a staff that only joins in at a later verse. Membership is all
  // that is needed: which verse it joins in on is answered by _stavesPlayingIn, which keeps
  // the staff itself out of every range before then.
  const lateEntryLineNumbers = new Set();
  for (const staffNumber of this._scoreData.staffEntersAtVerse?.keys() ?? []) {
    for (const lyricElement of meiParsed.querySelectorAll(`staff[n="${staffNumber}"] verse[ch-lyric-line-id]`)) {
      const lineNumber = this._verseLineNumber(lyricElement.getAttribute('ch-lyric-line-id'));
      if (!Number.isNaN(lineNumber)) lateEntryLineNumbers.add(lineNumber);
    }
  }

  // The staff and verse pairings the score engraves, each naming its id (the row), since the
  // ranges below pair every singing staff with every verse. Help text isn't sung, so isn't one.
  const engravedLyricLineIds = new Map();
  for (const lyricElement of meiParsed.querySelectorAll('staff verse[ch-lyric-line-id]')) {
    const lyricLineId = lyricElement.getAttribute('ch-lyric-line-id');
    const lineNumber = this._verseLineNumber(lyricLineId);
    if (!Number.isNaN(lineNumber)) {
      engravedLyricLineIds.set(`${lyricLineId.split('.')[0]}.${lineNumber}`, lyricLineId);
    }
  }

  for (const verseNumber of verseNumbers) {
    // Get chord position ranges
    const stavesPlaying = this._stavesPlayingIn(verseNumber);
    const verseLineNumbers = new Set([verseNumber]);
    // Lines that appear under the numbered verses are assumed to correspond to verse 1
    // (example: secondary lyrics in "Joy to the World", 1985 Hymns) -- unless an instruction
    // says which verse the staff carrying them joins in on, which _stavesPlayingIn answers.
    for (const num of additionalSecondaryLyricLineNumbers) {
      if (verseNumber === 1 || lateEntryLineNumbers.has(num)) verseLineNumbers.add(num);
    }
    // Only a line of the refrain's own. One engraved on a verse's line is already sung
    // wherever it stands alone, and naming it here would let a verse read the other
    // verse's words where the two are stacked.
    for (const num of refrainLineNumbers) {
      if (!verseNumbers.includes(num)) verseLineNumbers.add(num);
    }
    const rangeEntries = [];
    const claim = claims.get(verseNumber);
    const lineMarkers = markersByLine.get(verseNumber) ?? [];
    const lineCuts = lineMarkers.slice(1).filter(marker => timesMarked.get(marker.marker) === 1);
    // Before the first cut, the verse is the one the line's own opening label names -- which
    // is not always the line number ("Whenever I Think about Pioneers" opens line 2 with "3.")
    const opensWith = lineMarkers[0]?.marker ?? verseNumber;
    const markerAt = (chordPosition) => lineCuts
      .filter(cut => cut.chordPosition <= chordPosition).at(-1)?.marker ?? opensWith;
    // The ids naming a set of lyric lines: every pairing of a staff playing in this verse
    // with one of those lines, kept only where the score engraves that pairing.
    const lyricLineIdsFor = (lineNumbers) => {
      const ids = [];
      for (const staffNumber of stavesPlaying) {
        for (const lineNumber of lineNumbers) {
          const id = engravedLyricLineIds.get(`${staffNumber}.${lineNumber}`);
          if (id) ids.push(id);
        }
      }
      return ids;
    };
    const addRange = (start, end, ids) => {
      // A chorus is shared by every verse, so a verse marker never cuts one
      const cuts = chorusChordPositions.has(start) ? []
        : lineCuts.map(cut => cut.chordPosition).filter(cp => cp > start && cp < end);
      let from = start;
      for (const to of [...cuts, end]) {
        rangeEntries.push({
          range: { start: from, end: to, staffNumbers: stavesPlaying, lyricLineIds: ids },
          marker: markerAt(from),
        });
        from = to;
      }
    };
    let nextChordPosition = 0;
    let nextChorusCpRangeIndex = 0;
    while (nextChordPosition < this._scoreData.numChordPositions) {
      const cpStart = nextChordPosition;
      let cpEnd = this._scoreData.numChordPositions;
      let lyricLinesIds = lyricLineIdsFor(verseLineNumbers);
      if (nextChorusCpRangeIndex < chorusCpRanges.length) {
        const nextChorusCpRange = chorusCpRanges[nextChorusCpRangeIndex];
        if (nextChorusCpRange[0] === nextChordPosition) {
          cpEnd = nextChorusCpRange.at(-1) + 1;
          lyricLinesIds = lyricLineIdsFor(chorusLineNumbers);
          nextChorusCpRangeIndex++;
        } else {
          cpEnd = nextChorusCpRange[0];
        }
      }
      // A line claimed for this pass is named by the stretch it covers, so the section says
      // what is sung there rather than depending on the claim being read again
      // Where the claim covers the whole range, that leaves one range naming the claimed line
      if (claim && claim.start >= cpStart && claim.end <= cpEnd) {
        const claimedIds = lyricLineIdsFor([claim.lineNumber]);
        if (claim.start > cpStart) addRange(cpStart, claim.start, lyricLinesIds);
        addRange(claim.start, claim.end, claimedIds);
        if (claim.end < cpEnd) addRange(claim.end, cpEnd, lyricLinesIds);
      } else {
        addRange(cpStart, cpEnd, lyricLinesIds);
      }
      nextChordPosition = cpEnd;
    }

    // Add extra chorus for songs with initial chorus
    if (hasInitialChorus && verseNumber === verseNumbers.at(-1) && rangeEntries.length > 1) {
      rangeEntries.push(rangeEntries.at(-2));
    }

    // Ranges that run on from each other and are the same kind of music are one section: a
    // chorus whose middle stretch reads a different lyric line is still one chorus. Only
    // contiguous ones, so the repeated range an initial chorus adds stays a section of its own.
    const groups = [];
    for (const { range: chordPositionRange, marker } of rangeEntries) {
      const isChorus = chorusChordPositions.has(chordPositionRange.start);
      const group = groups.at(-1);
      if (group && group.isChorus === isChorus && group.marker === marker
        && group.ranges.at(-1).end === chordPositionRange.start) {
        group.ranges.push(chordPositionRange);
      } else {
        groups.push({ isChorus: isChorus, marker: marker, ranges: [chordPositionRange] });
      }
    }

    for (const group of groups) {
      sections.push(this._newSection(group.isChorus
        ? { type: 'chorus', chordPositionRanges: group.ranges }
        // The marker is the score's own verse number, which the identity pass keeps
        : { type: 'verse', marker: group.marker, chordPositionRanges: group.ranges }));
    }
  }

  return sections;
}

ChScore.prototype._markSingleLineChordPositions = function (lyricChordPositionRanges, melodyLyricElements = this._melodyLyricElementIndex(), maxAllowedGap = this._maxLoneSyllables) {
  // This pass only ever stamps `true`, so it clears what it owns first, back to the unasked
  // state: the sections can be generated again over different ranges, and a flag left over
  // from the first pass would stand where the second one no longer marks it.
  for (const chordPosition of this._scoreData.chordPositions) chordPosition.isSingleLine = null;

  const lyricLinesByStaffAndCp = {};
  // Through the shared melody lyric index, which already grouped the elements by chord
  // position. Reading only verses on the melody note would miss a lower voice's words
  // entirely, and the padding below would absorb those positions as though nothing were sung.
  for (const chordPosition of melodyLyricElements.byChordPosition.keys()) {
    for (const lyric of this._stackedLyricElementsAt(chordPosition, melodyLyricElements)) {
      if (!lyric.querySelector('syl:not(:empty)')) continue;
      const [staffNumber, lineNumber] = lyric.getAttribute('ch-lyric-line-id').split('.').map(i => Number.parseInt(i));
      if (!Object.hasOwn(lyricLinesByStaffAndCp, staffNumber)) lyricLinesByStaffAndCp[staffNumber] = {};
      if (!Object.hasOwn(lyricLinesByStaffAndCp[staffNumber], chordPosition)) lyricLinesByStaffAndCp[staffNumber][chordPosition] = new Set();
      lyricLinesByStaffAndCp[staffNumber][chordPosition].add(lineNumber);
    }
  }

  const ecpToCp = [];
  for (const { chordPosition } of this._walkSungChordPositions(lyricChordPositionRanges)) {
    ecpToCp.push(chordPosition);
  }

  const singleLineCpRangesByStaff = {}
  for (const staffNumber of Object.keys(lyricLinesByStaffAndCp)) {
    let firstLyricEcp;
    const noLyricEcps = [];
    const oneLyricEcpRanges = [];
    const expandedChordPositions = [...ecpToCp.keys()];
    for (const ecp of expandedChordPositions) {
      const cp = ecpToCp[ecp];
      if (Object.hasOwn(lyricLinesByStaffAndCp[staffNumber], cp)) {
        if (firstLyricEcp == null) firstLyricEcp = ecp;
        if (lyricLinesByStaffAndCp[staffNumber][cp].size > 1 || oneLyricEcpRanges.length === 0) {
          oneLyricEcpRanges.push({
            start: null,
            end: null,
            lineNumbers: new Set(),
          })
        }
        if (lyricLinesByStaffAndCp[staffNumber][cp].size === 1) {
          if (oneLyricEcpRanges.at(-1).start == null) oneLyricEcpRanges.at(-1).start = ecp;
          oneLyricEcpRanges.at(-1).end = ecp + 1;
          oneLyricEcpRanges.at(-1).lineNumbers.add(lyricLinesByStaffAndCp[staffNumber][cp].values().next().value)
        }
      } else {
        noLyricEcps.push(ecp);
      }
    }

    // Filter out invalid ranges, expand ranges to include adjacent expanded chord positions with no lyrics
    const filteredEcpRanges = [];
    for (const oneLyricEcpRange of oneLyricEcpRanges) {
      if (!oneLyricEcpRange.start || oneLyricEcpRange.end - oneLyricEcpRange.start <= maxAllowedGap) {
        continue;
      }
      let rangeStart = oneLyricEcpRange.start;
      let rangeEnd = oneLyricEcpRange.end;
      if (rangeStart === firstLyricEcp) while (noLyricEcps.includes(rangeStart - 1)) rangeStart -= 1;
      while (noLyricEcps.includes(rangeEnd)) rangeEnd += 1;
      filteredEcpRanges.push({
        start: rangeStart,
        end: rangeEnd,
        lineNumbers: oneLyricEcpRange.lineNumbers,
      });
      for (let ecp = rangeStart; ecp < rangeEnd; ecp++) {
        this._scoreData.chordPositions[ecpToCp[ecp]].isSingleLine = true;
      }
    }
    singleLineCpRangesByStaff[staffNumber] = filteredEcpRanges;
  }

  return singleLineCpRangesByStaff;
}


/********************** Private methods: normalize lyrics **********************/

// Lyric elements sung on the melody, in document order. Restricted to notes and chords on
// purpose: <section> also carries @ch-chord-position — as a space-separated list — so
// matching the attribute alone would sweep in every verse in the section, melody or not.
// Where a lower voice carries the tune ('SATB#A'), its words stay engraved on the voice
// above, so a verse there counts as the melody's. Above and same staff both matter: lyrics
// sit on a staff's top voice, so words *below* the melody are a second voice singing its
// own ("may rest, may rest" in "Come unto Jesus").
// Help text is left out. _singsMelodyWords is also what marks @ch-secondary.

// Every verse sung at each chord position, the tune's and the parts' alike, in the order the
// staves are read. `isMelody` tells one from the other: a page printing the words for the
// singers prints all of them, and matching a printed block against the tune alone misses a
// chorus whose parts echo it (see _normalizeSections).
ChScore.prototype._everyVoiceByChordPosition = function (melodyLyricElements) {
  const melody = new Set(melodyLyricElements?.lyricElements ?? []);
  const byChordPosition = new Map();
  for (const lyricElement of this._scoreData.meiParsed.querySelectorAll(
    ':is(note, chord) verse:not([ch-help-text]):has(syl:not(:empty):not([ch-help-text]))')) {
    const chordPosition = Number.parseInt(
      lyricElement.closest('note, chord')?.getAttribute('ch-chord-position'));
    if (Number.isNaN(chordPosition)) continue;
    const text = Array.from(lyricElement.querySelectorAll('syl:not([ch-help-text])'))
      .map(syl => syl.textContent).join('');
    if (!text.trim()) continue;
    if (!byChordPosition.has(chordPosition)) byChordPosition.set(chordPosition, []);
    byChordPosition.get(chordPosition).push({
      lyricLineId: lyricElement.getAttribute('ch-lyric-line-id'),
      isMelody: melody.has(lyricElement),
      text: text,
    });
  }
  return byChordPosition;
}

// The melody's verses, in one pass: the flat list, the same verses by chord position, and the
// lyric line numbers each section carries, built afresh on every call. Ask this rather than a
// section's own verses, which include the harmony parts' and misread a single-line chorus.
ChScore.prototype._melodyLyricElementIndex = function () {
  const meiParsed = this._scoreData.meiParsed;
  const melodyLayers = this._melodyLayerByStaffAndChordPosition();
  const lyricElements = [];
  const byChordPosition = new Map();
  const linesBySection = new Map();
  // A verse with nothing sung in it is the stub closing a melisma extender, which is
  // there to be drawn, not sung. Left in, it reads as a lyric line of its own and cuts
  // the stanza at the note it sits on ("For Health and Strength", "Faith").
  for (const lyricElement of meiParsed.querySelectorAll(
    ':is(note, chord) verse:not([ch-help-text]):has(syl:not(:empty):not([ch-help-text]))')) {
    // One walk up for the note or chord the verse hangs off and the section holding it,
    // rather than a closest() call for each. The holder is always the nearer of the two.
    let holder = null;
    let section = null;
    for (let ancestor = lyricElement.parentElement; ancestor; ancestor = ancestor.parentElement) {
      const name = ancestor.localName;
      if (!holder && (name === 'note' || name === 'chord')) holder = ancestor;
      else if (name === 'section' || name === 'ending') { section = ancestor; break; }
    }
    if (!holder) continue;
    if (!this._singsMelodyWords(holder, melodyLayers)) continue;

    lyricElements.push(lyricElement);
    const chordPosition = Number.parseInt(holder.getAttribute('ch-chord-position'));
    if (!Number.isNaN(chordPosition)) {
      if (!byChordPosition.has(chordPosition)) byChordPosition.set(chordPosition, []);
      byChordPosition.get(chordPosition).push(lyricElement);
    }
    if (section) {
      const lineNumber = this._verseLineNumber(lyricElement.getAttribute('ch-lyric-line-id'));
      if (!Number.isNaN(lineNumber)) {
        if (!linesBySection.has(section)) linesBySection.set(section, new Set());
        linesBySection.get(section).add(lineNumber);
      }
    }
  }

  return { lyricElements, byChordPosition, linesBySection };
}

// Whether a note or chord is the one carrying the tune. Only a chord can hold the melody in
// a descendant; a bare note answers for itself.
ChScore.prototype._carriesMelody = function (element) {
  return element.matches('[ch-melody]')
    || (element.localName === 'chord' && element.querySelector('[ch-melody]') !== null);
}

// Whether the words on a note or chord are the melody's: on the voice carrying the tune, or
// engraved on a voice above it, which sings them too ('SATB#A' in "The Lord Is My Shepherd").
// Everything else is marked @ch-secondary.
ChScore.prototype._singsMelodyWords = function (element, melodyLayers) {
  return this._carriesMelody(element) || this._isAboveMelody(element, melodyLayers);
}

// Whether a note or chord sits above the voice carrying the tune, on that voice's own staff.
ChScore.prototype._isAboveMelody = function (element, melodyLayers) {
  const chordPosition = Number.parseInt(element.getAttribute('ch-chord-position'));
  const melodyLayer = melodyLayers.get(this._staffNumberOf(element))?.get(chordPosition);
  const layer = this._layerNumberOf(element);
  return layer !== null && melodyLayer !== undefined && layer < melodyLayer;
}

// Which staff an element is written on, as a number (NaN when it is on none, which compares
// false against every staff number rather than throwing).
ChScore.prototype._staffNumberOf = function (element) {
  return Number.parseInt(element?.closest('staff')?.getAttribute('n'));
}

// Which voice carries the tune on each staff, at every chord position it is being sung
// through — including the ones it doesn't articulate on, since a voice above it can be
// written more notes than it has ("In Deseret's" over a resting Tenor 2 in "High on the
// Mountain Top"). Across such a gap the answer is the lowest voice the tune is written in
// on either side of it, so a phrase's pickup is read the same way as the phrase.
ChScore.prototype._melodyLayerByStaffAndChordPosition = function () {
  const sungByStaff = new Map();
  for (const note of this._scoreData.meiParsed.querySelectorAll('note[ch-melody]')) {
    const staffNumber = this._staffNumberOf(note);
    const chordPosition = Number.parseInt(note.getAttribute('ch-chord-position'));
    const layer = this._layerNumberOf(note);
    if (Number.isNaN(staffNumber) || Number.isNaN(chordPosition) || layer === null) continue;
    if (!sungByStaff.has(staffNumber)) sungByStaff.set(staffNumber, new Map());
    const sung = sungByStaff.get(staffNumber);
    sung.set(chordPosition, Math.max(sung.get(chordPosition) ?? layer, layer));
  }

  const melodyLayers = new Map();
  const lastChordPosition = this._scoreData.numChordPositions - 1;
  for (const [staffNumber, sung] of sungByStaff) {
    const filled = new Map();
    const articulated = [...sung.keys()].sort((a, b) => a - b);
    for (let a = 0; a < articulated.length; a++) {
      const from = articulated[a];
      const next = articulated[a + 1];
      const gapLayer = Math.max(sung.get(from), sung.get(next) ?? sung.get(from));
      filled.set(from, sung.get(from));
      for (let cp = from + 1; cp < (next ?? lastChordPosition + 1); cp++) filled.set(cp, gapLayer);
    }
    melodyLayers.set(staffNumber, filled);
  }

  // A tune on a staff without words of its own sings the words of the nearest staff above
  // that has them ('SS+A#A' in "The Lord Is My Shepherd" (Women), whose melody staff is
  // bare). Every voice there counts as above the tune, so a layer of Infinity. Only a bare
  // staff hands its words up: a descant over a melody with words stays the descant's.
  const worded = new Set();
  for (const lyricElement of this._scoreData.meiParsed.querySelectorAll(
    ':is(note, chord) verse:not([ch-help-text]):has(syl:not(:empty):not([ch-help-text]))')) {
    worded.add(this._staffNumberOf(lyricElement));
  }
  for (const [staffNumber, filled] of [...melodyLayers]) {
    if (worded.has(staffNumber)) continue;
    const standIn = Math.max(...[...worded].filter(n => n < staffNumber));
    if (!Number.isFinite(standIn)) continue;
    if (!melodyLayers.has(standIn)) melodyLayers.set(standIn, new Map());
    const standInLayers = melodyLayers.get(standIn);
    for (const chordPosition of filled.keys()) {
      if (!standInLayers.has(chordPosition)) standInLayers.set(chordPosition, Infinity);
    }
  }
  return melodyLayers;
}

// Which voice of its staff an element is written in. Odd layers are stems up (the upper
// voice), so a smaller number is the voice above — the same convention the parse reads
// stem direction from.
ChScore.prototype._layerNumberOf = function (element) {
  const layer = Number.parseInt(element.closest('layer')?.getAttribute('n'));
  return Number.isNaN(layer) ? null : layer;
}

// The verses stacked on the same notes, as their verse numbers -- how many times the music
// has to be played for all of them to be sung. Only lines sharing a note with another count:
// a refrain printed on its own line is sung on every pass, not once per verse.
ChScore.prototype._stackedVerseLines = function (melodyLyricElements = this._melodyLyricElementIndex()) {
  const stacked = new Set();
  for (const lyricElements of melodyLyricElements.byChordPosition.values()) {
    const sung = lyricElements.filter(lyricElement => lyricElement.querySelector('syl:not(:empty):not([ch-help-text])'));
    if (sung.length < 2) continue;
    for (const lyricElement of sung) {
      const lineNumber = this._verseLineNumber(lyricElement.getAttribute('ch-lyric-line-id'));
      if (!Number.isNaN(lineNumber)) stacked.add(lineNumber);
    }
  }
  return [...stacked].sort((a, b) => a - b);
}

// Whether more than one of the melody's lyric elements is engraved at the same moment.
// _verseSoundingAt takes the first line outright when a scope carries only one, instead of
// matching by pass, and this is the signal behind that.
//
// Counted per chord position, which spans staves. Anything scoped to one staff or one note
// reads "single line" throughout a 'Two-Part' score, where each part's own verse sits alone
// on its own staff -- so _scoreData.chordPositions[].isSingleLine (per staff, built for
// divisi like Soprano 1/2) needs a hasTwoPartMelody guard wherever it is used, and this
// signal does not.
ChScore.prototype._hasStackedMelodyLyrics = function (chordPosition, melodyLyricElements) {
  return this._stackedLyricElementsAt(chordPosition, melodyLyricElements).length > 1;
}

// The lyric lines the music carries at one chord position. A line an instruction claimed for
// a single pass ("(4th verse)") is not one of them: only it or the line it is printed over is
// ever sung there, so the music is single-line per pass. Kept only where a line remains --
// where the claimed line sings alone, it is still what the music carries.
ChScore.prototype._stackedLyricElementsAt = function (chordPosition, melodyLyricElements) {
  const lyricElements = melodyLyricElements.byChordPosition.get(chordPosition) ?? [];
  // Called per chord position per range, and almost no score claims a line for one pass, so
  // the common case answers without building a second array
  if (!lyricElements.some(lyricElement => lyricElement.hasAttribute('ch-pass'))) return lyricElements;
  const stacking = lyricElements.filter(lyricElement => !lyricElement.hasAttribute('ch-pass'));
  return stacking.length > 0 ? stacking : lyricElements;
}

// Which lyric element engraved at one chord position is sounding on this pass, as an index into the list (-1 for none). Used for score expansion and lyric extraction.
// The index is into `verseElements` as passed, and the two callers filter it differently:
// extraction passes the melody's lyric elements at the chord position, minus skipped
// verses; expansion passes every <verse> on one note or chord, since it removes them from
// the DOM. So compare the two by element, never by index.
// isSingleLine is caller-supplied. Both measure it the same way (see
// _hasStackedMelodyLyrics), but extraction scopes it to a range and expansion to a section.
ChScore.prototype._lyricElementSoundingAt = function (lyricElements, passNumber, isSingleLine) {
  const engraved = Array.from(lyricElements);
  // Skip lyric elements with empty syllables (melisma extender end), and ones that are help
  // text rather than words to sing
  const sungIndices = engraved
    .map((lyricElement, index) => index)
    .filter(index => engraved[index].matches(
      'verse:not([ch-help-text]):has(syl:not(:empty):not([ch-help-text]))'));
  const sungElements = sungIndices.map(index => engraved[index]);
  if (sungElements.length === 0) return -1;
  const soundingIndex = (index) => (index >= 0 && index < sungElements.length ? sungIndices[index] : -1);

  // A pickup engraved inside a repeat carries only the lyric elements it leads into, each
  // labelled ("2.", "3."), so @n doesn't line up with the pass count — take them in
  // engraved order. One labelled verse counts too, but only when its label names a verse
  // other than its own lyric line. Checked before the single-line rule, which would
  // otherwise always win and return 0.
  const allLabelled = sungElements.every(ve => ve.querySelector('label'));
  const namesAnotherVerse = () => this._markerNumber(sungElements[0].querySelector('label')?.textContent)
    !== this._verseLineNumber(sungElements[0].getAttribute('ch-lyric-line-id'));
  if (allLabelled && (sungElements.length > 1 || namesAnotherVerse())) {
    // Out of range on later passes, which is correct: the pickup is sung once per verse
    return soundingIndex(passNumber - 1);
  }

  if (isSingleLine) return soundingIndex(0);
  // A chorus alone at its chord position is everyone's words, whichever pass this is -- however
  // few syllables it runs to, which is what isSingleLine asks
  if (sungElements.length === 1 && sungElements[0].matches('[label="chorus"], [ch-chorus]')) {
    return soundingIndex(0);
  }
  return soundingIndex(sungElements
    .findIndex(ve => this._verseLineNumber(ve.getAttribute('ch-lyric-line-id')) === passNumber));
}

// The chord position each system starts at -- where the engraver wrapped the music onto a new
// line. Hymn engraving often puts a phrase to a system, so it is evidence, but weak: how much
// fits on a line is as much a question of page width as of phrasing.
ChScore.prototype._systemBreakChordPositions = function () {
  if (this._scoreData.systemBreakChordPositions) return this._scoreData.systemBreakChordPositions;
  const chordPositions = new Set();
  for (const sb of this._scoreData.meiParsed?.querySelectorAll('sb') ?? []) {
    let node = sb;
    let found = null;
    while (node && found === null) {
      node = node.nextElementSibling ?? node.parentElement?.nextElementSibling;
      if (!node) break;
      const element = node.hasAttribute?.('ch-chord-position')
        ? node : node.querySelector?.('[ch-chord-position]');
      if (element) found = Number.parseInt(element.getAttribute('ch-chord-position'));
    }
    if (found !== null && !Number.isNaN(found)) chordPositions.add(found);
  }
  this._scoreData.systemBreakChordPositions = chordPositions;
  return chordPositions;
}

// Round markers, by the chord position they're engraved at. The marker is the dir's own
// text; @ch-round-marker only flags which dirs are markers. Reading them by chord
// position is what re-emits each one on every pass through a repeat.
ChScore.prototype._getRoundMarkersByChordPosition = function () {
  const roundMarkersByChordPosition = new Map();
  for (const dir of this._scoreData.meiParsed.querySelectorAll('dir[ch-round-marker]')) {
    const chordPosition = Number.parseInt(dir.getAttribute('ch-chord-position'));
    if (Number.isNaN(chordPosition)) continue;
    if (!roundMarkersByChordPosition.has(chordPosition)) {
      roundMarkersByChordPosition.set(chordPosition, dir.textContent.trim());
    }
  }
  return roundMarkersByChordPosition;
}

// Lyric stanzas as sung, read off the score. Lyrics given to align against decide
// what the stanzas are; without them, the stanzas are read out of the score's own
// syllables.
ChScore.prototype._extractLyricStanzas = function (lyricChordPositionRanges, ecpStart, melodyLyricElements = this._melodyLyricElementIndex()) {
  const lyricsText = this._suppliedLyricsText;
  const gather = (ranges) => this._gatherSyllables(ranges, ecpStart, melodyLyricElements);
  if (!lyricsText) return this._getLyricsFromSyllables(gather(lyricChordPositionRanges));

  // A two-part song's verse sung by every part at once can give each part its own words:
  // "[Verse 3a]" the first part's, "[Verse 3b]" the second's. The first part's stanzas are
  // matched with the rest, following that part's lines; each later part's is matched against
  // its own syllables in the same verse and kept on that stanza.
  const partIds = this._scoreData.twoPartMelodyPartIds ?? [];
  const stanzaTexts = lyricsText.split('\n\n');
  const laterParts = partIds.length < 2 ? []
    : stanzaTexts.map(text => this._patterns.laterPartStanza.exec(text.trim())).filter(Boolean);
  if (laterParts.length === 0) {
    return this._alignSyllablesToLyrics(lyricsText, gather(lyricChordPositionRanges), this._scoreData.staffNumbers);
  }
  // A part's syllables, where a range naming lines of more than one part keeps only this part's
  // (a line is its staff's). Walked once per part.
  const syllablesByPart = new Map();
  const syllablesOf = (partId) => {
    if (!syllablesByPart.has(partId)) {
      const staves = new Set(Object.values(this._scoreData.partsById[partId].chordPositionRefs)
        .flatMap(ref => ref.staffNumbers ?? []).map(Number));
      syllablesByPart.set(partId, gather(lyricChordPositionRanges.map(range => {
        const own = range.lyricLineIds?.filter(id => staves.has(Number(id.split('.')[0])));
        return own?.length ? { ...range, lyricLineIds: own } : range;
      })));
    }
    return syllablesByPart.get(partId);
  };

  const stanzas = this._alignSyllablesToLyrics(stanzaTexts.filter(text => !this._patterns.laterPartStanza.test(text.trim())).join('\n\n'),
    syllablesOf(partIds[0]), this._scoreData.staffNumbers);
  for (const { input: text, 1: verseNumber, 2: letter } of laterParts) {
    const partId = partIds[letter.charCodeAt(0) - 'a'.charCodeAt(0)];
    const stanza = stanzas.find(candidate => candidate.marker === `${verseNumber}a`);
    if (!stanza || !partId) continue;
    // Only this verse's syllables, up to where the next stanza sung starts: the part sings its
    // own verse elsewhere too, and a moved tail word leaves the stanza's own end short
    const from = stanza.expandedChordPositions?.[0];
    const to = stanzas.slice(stanzas.indexOf(stanza) + 1).map(next => next.expandedChordPositions?.[0])
      .find(start => start > from) ?? Infinity;
    const syllables = from == null || Number.isNaN(from) ? [] : syllablesOf(partId)
      .filter(syllable => syllable.expandedChordPositions.some(ecp => ecp >= from && ecp < to));
    const [aligned] = this._alignSyllablesToLyrics(text, syllables, this._scoreData.staffNumbers);
    const plain = text.split('\n').slice(1).join('\n');
    stanza.partLyrics = [...(stanza.partLyrics ?? [{
      partId: partIds[0], lyricsText: stanza.lyricsText, lyricsAnnotated: stanza.lyricsAnnotated,
    }]), {
      partId: partId,
      lyricsText: aligned?.lyricsText ?? plain,
      lyricsAnnotated: aligned?.lyricsAnnotated ?? plain,
    }];
  }
  return stanzas;
}

// Walk the chord positions in sung order and pull out the syllable engraved at each,
// as a flat list — one entry per syllable, carrying where it's sung and what line it's on
ChScore.prototype._gatherSyllables = function (lyricChordPositionRanges, ecpStart, melodyLyricElements = this._melodyLyricElementIndex()) {
  let extractedLyricSyllables = [];
  // Seed entry: chord positions sung before the first syllable have nowhere else to go
  extractedLyricSyllables.push({
    label: null,
    text: '',
    suffix: '',
    chordPositions: [],
    chordPositionRuns: [],
    expandedChordPositions: [],
    lyricLineIds: [],
  });
  const melodyLyricElementList = melodyLyricElements.lyricElements;
  const melodyLyricElementsByChordPosition = melodyLyricElements.byChordPosition;
  const roundMarkersByChordPosition = this._getRoundMarkersByChordPosition();
  let pendingRoundMarker = null;

  // In a 'Two-Part' score each part's verse is sung on its own pass, read by plain @n
  // matching in _verseSoundingAt; the later combined pass just repeats them, so it yields no
  // stanza and a trailing tag falls out as its own section. A labelled pickup into that
  // combined pass ("(3.)" in "A Child’s Prayer", 1989 CSB) would trip _verseSoundingAt's
  // "names another verse" rule and emit a spurious one-word verse, so pickups labelled
  // beyond the part count are dropped — whole words, since tail syllables carry no label of
  // their own and so are tracked per lyric line until the next word starts.
  const excludedLyricElements = new Set();
  if (this._scoreData.features.hasTwoPartMelody) {
    const partCount = this._scoreData.twoPartMelodyPartIds.length;
    const skipStateByLine = {};
    for (const lyricElement of melodyLyricElementList) {
      const lineId = lyricElement.getAttribute('ch-lyric-line-id');
      if (this._startsWord(lyricElement)) {
        const labelNumber = this._verseLabelNumber(lyricElement);
        skipStateByLine[lineId] = labelNumber != null && labelNumber > partCount;
      }
      if (skipStateByLine[lineId]) excludedLyricElements.add(lyricElement);
    }
  }

  // Single-line when no chord position in the range carries stacked melody lyrics;
  // computed up front because the walk below is flat.
  for (const range of lyricChordPositionRanges) {
    range.hasSingleLine = true;
    for (let cp = range.start; cp < range.end; cp++) {
      if (this._hasStackedMelodyLyrics(cp, melodyLyricElements)) range.hasSingleLine = false;
    }
  }
  let isFirstSyllableOfSection = false;
  // Carried alongside rather than folded into the flag above: this one must not break a
  // run before phrase detection has read it (see _splitRunsAtRepeatedSections).
  let isFirstSyllableOfRepeatedSection = false;
  // The other edge of the same boundary: music following a section the score plays more
  // than once is not more of it. Where a song opens with its chorus, this is the only mark
  // the verse's first syllable carries.
  let isFirstSyllableAfterRepeatedSection = false;
  let previousRangeWasRepeated = false;

  // Test cases:
  // "Gethsemane" (Hymns for Home and Church), "This Is the Christ" (Hymns for Home and Church), "Beautiful Savior" (1989 CSB) – complex sections
  // Japanese "When the Savior Comes Again" (Hymns for Home and Church) – ruby text
  // "Have I Done Any Good?" (1985 Hymns) – simple verses and chorus, but verses have chord positions with only one lyric syllable. When there's only one lyric syllable, it should be extracted only in the correct verse.
  for (const { range, chordPosition: cp, expandedChordPosition: ecpCounter, passNumber }
    of this._walkSungChordPositions(lyricChordPositionRanges, { ecpStart })) {
    if (cp === range.start) {
      isFirstSyllableOfSection = range.startsSection ?? false;
      isFirstSyllableOfRepeatedSection = range.startsRepeatedSection ?? false;
      isFirstSyllableAfterRepeatedSection = previousRangeWasRepeated && !isFirstSyllableOfRepeatedSection
        && !range.continuesRepeatedSection;
      previousRangeWasRepeated = isFirstSyllableOfRepeatedSection
        || (previousRangeWasRepeated && Boolean(range.continuesRepeatedSection));
    }
    // The per-staff signal needs the two-part guard; range.hasSingleLine does not
    // (see _hasStackedMelodyLyrics)
    const chordPositionIsSingleLine = this._scoreData.features.hasTwoPartMelody
      ? false : this._scoreData.chordPositions[cp].isSingleLine;
    let lyricElements = melodyLyricElementsByChordPosition.get(cp) ?? [];
    if (excludedLyricElements.size > 0) lyricElements = lyricElements.filter(ve => !excludedLyricElements.has(ve));
    const lyricIndex = this._lyricElementSoundingAt(lyricElements, passNumber,
      chordPositionIsSingleLine || range.hasSingleLine);
    let lyricElement = lyricElements[lyricIndex]; // undefined when -1
    // A range names the lyric lines it reads, so where the pass count picked a line the range
    // doesn't name, the section's answer stands. Corrects the choice rather than narrowing
    // what is chosen from: the pickup rule above indexes the whole stack by pass number.
    // Where the pass count named no line at all -- it looked for a line number the music
    // never carries -- the range's answer stands in for it rather than only correcting it.
    // Only the tune's words stand in: a line named here can be secondary at this chord position
    // (the echo on a chorus that another verse's line sings as melody), and a secondary syllable
    // is never taken for its line's name.
    if (range.lyricLineIds?.length
      && !(lyricElement && range.lyricLineIds.includes(lyricElement.getAttribute('ch-lyric-line-id')))) {
      lyricElement = lyricElements.find(ve => !ve.hasAttribute('ch-secondary')
        && range.lyricLineIds.includes(ve.getAttribute('ch-lyric-line-id'))) ?? lyricElement;
    }

    // A round marker is engraved where the voice enters, which isn't always the chord
    // position its word starts on — it can land on a held note with no lyric, or on
    // the tail syllable of the word before. It belongs to the next word start.
    if (roundMarkersByChordPosition.has(cp) && !pendingRoundMarker) {
      pendingRoundMarker = roundMarkersByChordPosition.get(cp);
    }

    if (lyricElement) {
      const label = lyricElement.querySelector('label');
      const verseLabel = lyricElement.getAttribute('label');
      const sylElements = Array.from(
        lyricElement.querySelectorAll('syl:not(:empty):not([ch-help-text])'));
      const text = sylElements.map(syl => (syl.textContent.replace(/[\-\‑\s]+$/, '').trim() + ' ').trim()).join(' ').trim() || null;
      const startsWord = !['m', 't'].includes(sylElements[0]?.getAttribute('wordpos'));
      const roundMarker = startsWord ? pendingRoundMarker : null;
      if (roundMarker) pendingRoundMarker = null;
      extractedLyricSyllables.push({
        label: label ? label.textContent.trim() : null,
        text: text,
        syls: sylElements.map(syl => ({
          text: syl.textContent.trim(),
          wordpos: syl.getAttribute('wordpos'),
          italic: syl.getAttribute('fontstyle') === 'italic',
          bold: syl.getAttribute('fontweight') === 'bold',
          // From injectedSyllables (see _syllableConnectors)
          injected: syl.hasAttribute('ch-injected'),
          lineEnd: syl.hasAttribute('ch-line-end'),
          wordBreak: syl.hasAttribute('ch-wbr'),
          hyphen: syl.hasAttribute('ch-hyphen'),
        })),
        // lyric@name="chorus" says every verse sings these words, a chorus and a refrain alike,
        // so it's a flag rather than a type (see _normalizeLyricLineNumbers)
        verseLabel: verseLabel === 'chorus' ? null : verseLabel,
        isShared: verseLabel === 'chorus',
        // The element these words were read off, so the stanza they land in can name it
        // later without re-deriving the link from chord positions and lyric line ids
        lyricElement: lyricElement,
        // Kept out of text so _alignSyllablesToLyrics, which matches these against
        // lyrics that already carry their own markers, is unaffected
        roundMarker: roundMarker,
        chordPositions: [cp],
        chordPositionRuns: [[cp, cp + 1]],
        expandedChordPositions: [ecpCounter],
        lyricLineIds: [lyricElement.getAttribute('ch-lyric-line-id')],
        // Whether this is a passage everyone sings, rather than one verse's own words:
        // read here, where the walk already knows it, for the chorus test below
        isSingleLine: chordPositionIsSingleLine || range.hasSingleLine || false,
        startsSection: isFirstSyllableOfSection,
        startsRepeatedSection: isFirstSyllableOfRepeatedSection,
        followsRepeatedSection: isFirstSyllableAfterRepeatedSection,
        sectionType: range.sectionType ?? null,
        sectionIndex: range.sectionIndex ?? null,
      });
      isFirstSyllableOfSection = false;
      isFirstSyllableOfRepeatedSection = false;
      isFirstSyllableAfterRepeatedSection = false;
    } else {
      const currentSyllable = extractedLyricSyllables.at(-1);
      currentSyllable.chordPositions.push(cp);
      currentSyllable.expandedChordPositions.push(ecpCounter);
      // The walk already knows whether this position continues the run or starts a
      // new one — record that now rather than re-deriving it later by rescanning
      // chordPositions for gaps (see _getLyricsFromSyllables' use of this).
      const lastRun = currentSyllable.chordPositionRuns.at(-1);
      if (lastRun && cp === lastRun[1]) lastRun[1] = cp + 1;
      else currentSyllable.chordPositionRuns.push([cp, cp + 1]);
    }
  }

  if (this._scoreData.features.hasTwoPartMelody) {
    // A part's tail word engraved in a shared repeat ending is walked before that part
    // resumes its own verse body, so it lands ahead of the run it belongs with
    // ("here." in "Love Is Spoken Here", 1989 CSB). Spotted as two adjacent same-line
    // syllables running backwards, and moved to the end of the run it precedes.
    for (let i = 1; i < extractedLyricSyllables.length; i++) {
      const prev = extractedLyricSyllables[i - 1];
      const cur = extractedLyricSyllables[i];
      const lineId = prev.lyricLineIds[0];
      if (!lineId || lineId !== cur.lyricLineIds[0]) continue;
      if (cur.chordPositions[0] >= prev.chordPositions.at(-1)) continue;
      let runEnd = i;
      while (runEnd < extractedLyricSyllables.length && extractedLyricSyllables[runEnd].lyricLineIds[0] === lineId) runEnd++;
      const [moved] = extractedLyricSyllables.splice(i - 1, 1);
      extractedLyricSyllables.splice(runEnd - 1, 0, moved);
    }

    // That tail word can also be engraved again before a repeat-back or a tag with nothing
    // new to say ("thee."/"heav'n." in "A Child’s Prayer"). Compared against the last word on
    // the same lyric line rather than the immediately preceding one, since the other part's
    // whole verse can sit between the two in this flat, interleaved list.
    const lastTextByLineId = {};
    extractedLyricSyllables = extractedLyricSyllables.filter(entry => {
      const lineId = entry.lyricLineIds[0];
      if (!lineId || !entry.text) return true;
      const foldedText = entry.text.toLowerCase();
      if (lastTextByLineId[lineId] === foldedText) return false;
      lastTextByLineId[lineId] = foldedText;
      return true;
    });
  }


  // Whether each syllable opens a word, read from the sequence rather than its own @wordpos,
  // which an engraving can contradict ('pre' initial, then 'pare' single). Tracked per lyric line
  // in sung order; a word left open carries into a line with none of its own, begun on a verse's
  // line and finished on the one every verse sings ("Be-" / "cause" in "Because God Loves Me").
  const wordPendingByLine = new Map();
  let previousLineId = null;
  for (const syllable of extractedLyricSyllables) {
    const syls = syllable.syls ?? [];
    if (syls.length === 0) continue;
    const lyricLineId = syllable.lyricLineIds?.[0] ?? '';
    const continuesAcrossLines = previousLineId !== null && previousLineId !== lyricLineId
      && wordPendingByLine.get(previousLineId) && !wordPendingByLine.has(lyricLineId);
    syllable.startsWord = !wordPendingByLine.get(lyricLineId) && !continuesAcrossLines;
    if (continuesAcrossLines) wordPendingByLine.set(previousLineId, false);
    wordPendingByLine.set(lyricLineId, ['i', 'm'].includes(syls.at(-1).wordpos));
    previousLineId = lyricLineId;
  }

  return extractedLyricSyllables;
}

// Match the syllables sung in the score against lyrics given to align them to, and
// return those lyrics as stanzas, each syllable marked with where it's sung. Takes
// everything it needs as arguments, so it can be exercised without a loaded score.
ChScore.prototype._alignSyllablesToLyrics = function (expandedLyrics, syllables, staffNumbers) {
  if (!expandedLyrics) return [];
  if (!syllables || syllables.length === 0) return [];

  const stanzas = [];

  // Extract stanza headers
  expandedLyrics = expandedLyrics.replace(/\[([^\]]*)\]\n/g, (_, name) => {
    const parts = name.split(' ');
    stanzas.push({
      name,
      type: parts[0].toLowerCase(),
      marker: parts[1] ?? null,
      lyricsText: '',
      lyricsAnnotated: '',
      chordPositionRanges: [],
      expandedChordPositions: [],
      lyricElements: [],
    });
    return '';
  });

  // Where an optional break (<wbr>) lets a line divide: the word after it, recorded the way a
  // line start is. The tag stays in the text, which matching skips like any other.
  const optionalStartOffsets = [...expandedLyrics.matchAll(/<wbr\s*\/?>/gi)]
    .map(match => match.index + match[0].length);

  const { normText, posMap } = this._normalizeLyricsForMatching(expandedLyrics);
  let pos = 0;
  const insertions = [];
  let currentStanzaIndex = 0;

  // Where every blank line falls, found once up front for the walk below
  const stanzaBreakOffsets = [];
  for (let at = expandedLyrics.indexOf('\n\n'); at !== -1; at = expandedLyrics.indexOf('\n\n', at + 1)) {
    stanzaBreakOffsets.push(at);
  }
  let nextBreak = 0;

  // Where every line inside a stanza begins. The supplied text's own line division is kept
  // verbatim, so these are the line breaks of the answer -- and reading back which chord
  // position each one lands on is what turns hand-checked lyrics into a lyricLinesTemplate.
  // A blank line opens a stanza, not a line, so it is not one of these.
  const lineStartOffsets = [];
  for (let at = expandedLyrics.indexOf('\n'); at !== -1; at = expandedLyrics.indexOf('\n', at + 1)) {
    if (expandedLyrics[at + 1] !== '\n' && expandedLyrics[at - 1] !== '\n') lineStartOffsets.push(at + 1);
  }
  let nextLineStart = 0;
  let nextOptionalStart = 0;
  const breakers = new Map();
  const singers = new Map();
  const optionalBreakers = new Map();

  // Memoized: a song repeats its syllables across verses, and the fold is the same
  // document-scale normalizer either way (see _addPrintedLineBonus, which caches too).
  const foldedSyllables = new Map();
  const foldSyllable = (text) => {
    if (!foldedSyllables.has(text)) foldedSyllables.set(text, this._foldForMatching(text));
    return foldedSyllables.get(text);
  };
  // What the fold drops from the front of a syllable ("’" in "’ry"), memoized for the same
  // reason: the syllables come round again on every verse
  const droppedPrefixes = new Map();
  const droppedPrefixOf = (text) => {
    if (!droppedPrefixes.has(text)) {
      let dropped = 0;
      while (dropped < text.length && foldSyllable(text.slice(0, dropped + 1)) === '') dropped += 1;
      droppedPrefixes.set(text, text.slice(0, dropped));
    }
    return droppedPrefixes.get(text);
  };

  const claimForCurrentStanza = (syllable) => {
    if (currentStanzaIndex >= stanzas.length) return;
    for (const run of syllable.chordPositionRuns) {
      this._addChordPositionRun(stanzas[currentStanzaIndex].chordPositionRanges, run,
        syllable.lyricLineIds, staffNumbers);
    }
    stanzas[currentStanzaIndex].expandedChordPositions.push(...syllable.expandedChordPositions);
    // Same record the extracted-lyrics path keeps, so a stanza names its verse elements
    // whichever way its words were arrived at
    if (syllable.lyricElement) stanzas[currentStanzaIndex].lyricElements.push(syllable.lyricElement);
  };

  // Match each syllable
  for (const syllable of syllables) {
    const normSylText = foldSyllable(syllable.text);
    if (!normSylText) continue;

    const windowEnd = Math.min(pos + 20, normText.length);
    let matchPos = -1;
    let matched = false;

    // Try exact match first, within the window rather than the whole rest of the text:
    // a hit past the window is discarded anyway, so searching that far only costs a
    // scan of everything left whenever a syllable doesn't line up.
    for (let i = pos; i < windowEnd; i++) {
      if (normText.startsWith(normSylText, i)) { matchPos = i; matched = true; break; }
    }
    // Fuzzy match
    if (!matched) {
      let bestPos = pos;
      let bestScore = 0;

      for (let i = pos; i < windowEnd; i++) {
        // Compared in place: a substring per candidate is an allocation per position
        const score = this._lyricSimilarity(normSylText, normText, i, normSylText.length);
        if (score > bestScore) {
          bestScore = score;
          bestPos = i;
        }
      }

      if (bestScore > 0.6) {
        matchPos = bestPos;
        matched = true;
      }
    }

    // Process the match
    if (matched) {
      let originalPos = posMap[matchPos] !== undefined ? posMap[matchPos] : expandedLyrics.length;

      // The match lands where the syllable's folded text begins, which can be inside the
      // syllable as engraved: "ev’rything" is cut "ev" + "’ry", and folding drops the
      // apostrophe. Back up over the part the fold dropped, but only where the lyrics spell
      // it the same way, so nothing is claimed that isn't this syllable's.
      const prefix = droppedPrefixOf(syllable.text ?? '');
      if (prefix && expandedLyrics.slice(originalPos - prefix.length, originalPos) === prefix) {
        originalPos -= prefix.length;
      }

      // Crossing a blank line means the next stanza has started. The matches only ever
      // move forward, so the breaks are walked once overall rather than re-counted out
      // of a fresh substring at every syllable.
      while (nextBreak < stanzaBreakOffsets.length && stanzaBreakOffsets[nextBreak] < originalPos) {
        nextBreak++;
        currentStanzaIndex = Math.min(currentStanzaIndex + 1, stanzas.length - 1);
      }

      // The first syllable at or past a line's first character is the one that line opens
      // on, so that is the chord position the break is written down as. Walked forward once
      // overall, like the stanza breaks above, since the matches only ever move forward.
      const chordPosition = syllable.chordPositions[0];
      if (chordPosition != null) {
        for (const lyricLineId of syllable.lyricLineIds ?? ['']) {
          this._addToSetMap(singers, chordPosition, lyricLineId);
        }
      }
      while (nextLineStart < lineStartOffsets.length
        && lineStartOffsets[nextLineStart] <= originalPos) {
        nextLineStart++;
        if (chordPosition == null) continue;
        for (const lyricLineId of syllable.lyricLineIds ?? ['']) {
          this._addToSetMap(breakers, chordPosition, lyricLineId);
        }
      }
      while (nextOptionalStart < optionalStartOffsets.length
        && optionalStartOffsets[nextOptionalStart] <= originalPos) {
        nextOptionalStart++;
        if (chordPosition == null) continue;
        for (const lyricLineId of syllable.lyricLineIds ?? ['']) {
          this._addToSetMap(optionalBreakers, chordPosition, lyricLineId);
        }
      }

      insertions.push([originalPos, this._syllableMarker(syllable)]);
      claimForCurrentStanza(syllable);
      pos = matchPos + normSylText.length;
    }

    // A syllable the match couldn't place is still sung, and still sung *here*: the walk is in
    // sung order. Left out, its chord positions join no stanza at all and the stanza covers a
    // fraction of the music it is sung to, while the words still look right. The match decides
    // which *words* these are, not which stanza sings them.
    if (!matched) claimForCurrentStanza(syllable);
  }

  if (this._scoreData) {
    this._scoreData.lyricLineBreaks = { breakers: breakers, singers: singers, optional: optionalBreakers };
  }

  for (const stanza of stanzas) {
    stanza.expandedChordPositions = [stanza.expandedChordPositions[0], stanza.expandedChordPositions.at(-1) + 1];
  }

  // The words as given, before any marker is spliced into them
  const plainStanzasText = expandedLyrics.split('\n\n');

  // Splice every marker in over one pass. Rebuilding the whole string per insertion is
  // quadratic in the number of syllables, which a long text feels.
  insertions.sort((a, b) => a[0] - b[0]);
  const pieces = [];
  let cut = 0;
  for (const [idx, marker] of insertions) {
    pieces.push(expandedLyrics.slice(cut, idx), marker);
    cut = idx;
  }
  pieces.push(expandedLyrics.slice(cut));
  expandedLyrics = pieces.join('');

  const stanzasText = expandedLyrics.split('\n\n');
  for (let sz = 0; sz < stanzas.length; sz++) {
    stanzas[sz].lyricsText = this._applyFindReplace((plainStanzasText[sz] ?? '').trim());
    stanzas[sz].lyricsAnnotated = this._applyFindReplace(stanzasText[sz].trim());
  }

  return stanzas;
}

// One text fold, its policy named by the caller: `strip` is a global character class to
// drop, `edges` trims all but letters and digits off both ends, `whitespace` is 'keep',
// 'collapse' or 'remove'. The two policies in use are _foldForMatching and _foldWord.
ChScore.prototype._foldText = function (text, { strip = null, edges = false, whitespace = 'keep' } = {}) {
  let folded = text ?? '';
  // Decomposed only to strip, so a combining mark is a character of its own for `strip`
  // to reach. With nothing to strip that round trip ends where it started, so it's the
  // recomposition alone that runs -- a lookup key shouldn't depend on how the engraver
  // happened to encode its accents.
  if (strip) folded = folded.normalize('NFD').replace(strip, '');
  folded = folded.normalize('NFC');
  if (edges) folded = folded.replace(this._patterns.punctuationAtEdges, '');
  if (whitespace === 'collapse') folded = folded.replace(/\s+/g, ' ').trim();
  else if (whitespace === 'remove') folded = folded.replace(/\s+/g, '');
  return folded.toLowerCase();
}

// Fold for matching one source's text against another's -- printed lyrics against sung
// syllables. Folds hard, since the two are typeset by different hands: only letters are
// left. Runs through _normalizeLyricsForMatching, not _foldText, so this policy has one
// implementation -- that one is also HTML-aware and maps each character back to its source.
ChScore.prototype._foldForMatching = function (text, whitespace = 'collapse') {
  const folded = this._normalizeLyricsForMatching(text ?? '', false).normText;
  return whitespace === 'remove' ? folded.replace(/\s+/g, '') : folded.trim();
}

// Fold one word for looking up in a word list -- _hyphenatedWords, _phraseFunctionWords.
// Trims the edges only, leaving the spelling as engraved: it can't fold like
// _foldForMatching, because accents tell hyphen-table entries apart ("ében-ézer") and
// dropping the apostrophe would collapse "we'll" onto "well" and "I'll" onto "ill".
ChScore.prototype._foldWord = function (word) {
  const bare = (word ?? '').split(this._patterns.hyphen).join('').replace(this._patterns.apostrophes, '’');
  return this._foldText(bare, { edges: true });
}

// Build a match-friendly version of the lyrics, with a map back to where each
// normalized character came from in the original text (HTML-aware).
// For <ruby> blocks, use the <rt> reading text for matching and map to the <ruby> tag position.
// For other HTML tags (<em>, <strong>, etc.), skip them entirely.
// For plain text, apply the existing normalization (strip accents, punctuation, digits; collapse whitespace).
// `withPosMap` false skips that map, for callers that only want the folded text --
// _foldForMatching runs per syllable and throws it away.
ChScore.prototype._normalizeLyricsForMatching = function (expandedLyrics, withPosMap = true) {
  const normChars = [];
  const posMap = withPosMap ? [] : null;
  const rubyRegex = /<ruby[^>]*>[\s\S]*?<\/ruby>/gi;
  const stripRe = this._patterns.matchingStrip;
  let lastPlainIndex = 0;
  let rubyMatch;

  // Normalize a single character into normChars/posMap.
  // When collapseWhitespace is true, runs of whitespace become a single space.
  function addNormChar(char, position, collapseWhitespace) {
    const norm = char.normalize('NFD').replace(ChScore.prototype._patterns.diacriticMarks, '').toLowerCase();
    if (norm && !/\s/.test(norm)) {
      for (const ch of norm) {
        normChars.push(ch);
        posMap?.push(position);
      }
    } else if (collapseWhitespace && /\s/.test(norm) && normChars.at(-1) !== ' ') {
      normChars.push(' ');
      posMap?.push(position);
    }
  }

  function addPlainText(text, startOriginalIndex) {
    for (let j = 0; j < text.length; j++) {
      const char = text[j];
      // Skip HTML tags (e.g. <em>, </strong>, <span class="...">)
      if (char === '<') {
        const closeIdx = text.indexOf('>', j);
        if (closeIdx !== -1) { j = closeIdx; continue; }
      }
      // Skip punctuation, digits, and combining marks
      if (stripRe.test(char)) continue;
      addNormChar(char, startOriginalIndex + j, true);
    }
  }

  while ((rubyMatch = rubyRegex.exec(expandedLyrics)) !== null) {
    if (rubyMatch.index > lastPlainIndex) {
      addPlainText(expandedLyrics.substring(lastPlainIndex, rubyMatch.index), lastPlainIndex);
    }
    const rtMatch = rubyMatch[0].match(/<rt>(.*?)<\/rt>/i);
    const reading = rtMatch ? rtMatch[1] : '';
    for (const char of reading) addNormChar(char, rubyMatch.index, false);
    lastPlainIndex = rubyRegex.lastIndex;
  }
  if (lastPlainIndex < expandedLyrics.length) {
    addPlainText(expandedLyrics.substring(lastPlainIndex), lastPlainIndex);
  }

  return { normText: normChars.join(''), posMap: posMap };
}

// Longest common substring similarity (like Python's SequenceMatcher)
// `from`/`length` read a window of str2 in place, so a caller scanning many candidate
// positions doesn't allocate a substring for each one.
ChScore.prototype._lyricSimilarity = function (str1, str2, from = 0, length = null) {
  const len1 = str1.length;
  // Clamped to what is actually there, the way a substring past the end comes back short
  const available = str2.length - from;
  const len2 = length == null ? available : Math.min(length, available);
  if (len1 + len2 === 0) return 0;

  // The longest common substring only ever reads the row above, so one row does --
  // walked backwards, where row[i - 1] is still the previous column's value. Reused
  // between calls: this runs once per candidate position of every unmatched syllable.
  let row = ChScore.prototype._similarityRow;
  if (!row || row.length < len1 + 1) row = ChScore.prototype._similarityRow = new Int32Array(len1 + 1);
  row.fill(0, 0, len1 + 1);

  let maxLen = 0;
  for (let j = 1; j <= len2; j++) {
    const char2 = str2[from + j - 1];
    for (let i = len1; i >= 1; i--) {
      row[i] = str1[i - 1] === char2 ? row[i - 1] + 1 : 0;
      if (row[i] > maxLen) maxLen = row[i];
    }
  }
  return (maxLen * 2) / (len1 + len2);
}

// Add where a syllable is sung to a stanza's chord position ranges. The last range grows where
// the syllable starts where it ends, or carries on from it over a gap (see _continuesOverGap), on
// the same staves and lyric lines; anything else -- a jump back into a repeat, a gap the stanza
// skips, a move onto another lyric line -- opens a range of its own.
ChScore.prototype._addChordPositionRun = function (ranges, [start, end], lyricLineIds, staffNumbers) {
  const last = ranges.at(-1);
  if (last
    && last.staffNumbers.toString() === staffNumbers.toString()
    && last.lyricLineIds.toString() === lyricLineIds.toString()
    && (start === last.end || (start > last.end && this._continuesOverGap(last.end, start, lyricLineIds)))) {
    last.end = Math.max(last.end, end);
  } else {
    ranges.push({ start, end, staffNumbers, lyricLineIds: [...lyricLineIds] });
  }
}

// Whether one lyric line carries on into another. A line is identified per staff ("2.1" is
// staff 2's first line), so the tune moving staves mid-verse reads as a change of line where
// the same words are really continuing. Two-part scores keep the distinction: there each
// staff's line is its own part's.
ChScore.prototype._continuesLyricLine = function (lyricLineId, nextLyricLineId) {
  if (lyricLineId === nextLyricLineId) return true;
  if (this._scoreData.features.hasTwoPartMelody) return false;
  return lyricLineId?.split('.')[1] === nextLyricLineId?.split('.')[1];
}

// Whether the verse's music carries on around a passage every verse sings -- verse words before
// it in its first syllable's section and after it in its last's -- making it the verse's refrain
// ("When I Go to Church") rather than a chorus. A chorus with a section of its own has no verse
// after it there, even where its pickup ends the verse's section ("Gethsemane").
ChScore.prototype._isWithinVerse = function (firstChordPosition, lastChordPosition, melodyLyricElements) {
  const byChordPosition = melodyLyricElements.byChordPosition;
  const first = byChordPosition.get(firstChordPosition)?.[0]?.closest('ending, section');
  const last = byChordPosition.get(lastChordPosition)?.[0]?.closest('ending, section');
  if (!first || !last) return false;
  const hasVerseIn = (lyricElements, section) => lyricElements.some(lyricElement =>
    lyricElement.getAttribute('label') !== 'chorus' && lyricElement.closest('ending, section') === section);
  let before = false;
  let after = false;
  for (const [chordPosition, lyricElements] of byChordPosition) {
    if (!before && chordPosition < firstChordPosition) before = hasVerseIn(lyricElements, first);
    if (!after && chordPosition > lastChordPosition) after = hasVerseIn(lyricElements, last);
    if (before && after) return true;
  }
  return false;
}

// A chorus the engraving labels, but which the verse sings its way through and out of again, is
// that verse's own refrain, not a chorus ("When I Go to Church"). Marked on the syllables because
// a complex-sections score's sections come from the stanzas, so nothing asks before the runs
// are cut; _generateSectionsFromSimpleScore asks _isWithinVerse the same way.
ChScore.prototype._markMidVerseRefrains = function (syllables) {
  // Only where the types were inferred: a caller who hands in sections, or a template naming
  // them, has said what this passage is, and a chorus they named is a chorus however the verse
  // around it reads. Read as a refrain it is typed 'verse', which no longer matches the section
  // declared for it, and the pairing of stanzas to sections stops there.
  if ((this._scoreData?.sections?.length ?? 0) > 0) return;

  const typeOf = (syllable) => syllable.sectionType ?? (syllable.isShared ? 'chorus' : syllable.verseLabel ?? null);
  const lineOf = (syllable) => syllable.lyricLineIds?.[0] ?? null;
  // Built on first use: most scores have no labelled stretch to ask about
  let melodyLyricElements = null;

  // The syllables as contiguous stretches of one type on one lyric line
  const stretches = [];
  for (const syllable of syllables) {
    if (!syllable.text) continue;
    const previous = stretches.at(-1);
    if (previous && previous.type === typeOf(syllable) && previous.line === lineOf(syllable)) {
      previous.syllables.push(syllable);
      continue;
    }
    stretches.push({ type: typeOf(syllable), line: lineOf(syllable), syllables: [syllable] });
  }

  for (let index = 1; index < stretches.length - 1; index++) {
    const stretch = stretches[index];
    if (stretch.type !== 'chorus') continue;
    const before = stretches[index - 1];
    const after = stretches[index + 1];
    // Bracketed by the verse, which goes into it and comes back out
    if (before.type !== 'verse' || after.type !== 'verse') continue;
    melodyLyricElements ??= this._melodyLyricElementIndex();
    if (!this._isWithinVerse(stretch.syllables[0].chordPositions[0],
      stretch.syllables.at(-1).chordPositions.at(-1), melodyLyricElements)) continue;
    // The verse resuming, not the next one starting: a verse number after the chorus says
    // a new verse begins there. "Grandmother" carries the chorus between verses and marks
    // each one "2.", "3."; its chorus is a chorus, and only the unlabelled case is a
    // refrain the verse sings its way out of.
    if (after.syllables[0]?.label) continue;
    // And the verse has to actually resume: a syllable or two after the chorus is a
    // fragment left over from it -- "Grandmother" closes on "you." in a third ending --
    // not the verse carrying on, which would make its chorus a refrain wrongly.
    if (after.syllables.length <= this._maxPickupSyllables) continue;
    for (const syllable of stretch.syllables) syllable.refrainOfLine = before.line;
  }
}

ChScore.prototype._syllableStanzaRuns = function (syllables) {
  this._markMidVerseRefrains(syllables);
  const runs = [];
  let current = null;
  for (const syllable of syllables) {
    let lyricLineId = syllable.lyricLineIds?.[0] ?? null;
    if (!lyricLineId || !syllable.text) continue;
    // A section says what it is; fall back to the lyric element's own label for scores walked
    // without sections to align to. Words every verse sings aren't typed: whether they're a
    // chorus or a refrain is left to the runs (_markSingleLineRunsAsChorus, the refrain tests).
    let type = syllable.sectionType ?? syllable.verseLabel ?? null;
    // A refrain the verse sings through belongs to the verse, whichever line it is
    // engraved on and whatever the engraving calls it
    if (syllable.refrainOfLine) {
      lyricLineId = syllable.refrainOfLine;
      type = 'verse';
    }
    // Words every verse sings are a line of their own, whatever number they're engraved on
    const isShared = syllable.isShared && !syllable.refrainOfLine;

    // Inside one section the lyric line may change and change back, and it is still one
    // stanza; only across sections does a new line start a new run
    const sameSection = current && syllable.sectionIndex != null
      && syllable.sectionIndex === current.sectionIndex;
    const startsNewRun = !current
      || syllable.startsSection
      // An engraved verse number, and music heard again, each start a stanza -- unless they are
      // this same section's own second range coming past its own written positions, which is a
      // two-part song's third pass reading the engraved "2." again. The number has to be this
      // run's *own* again: a different one inside one section is a second stanza.
      // Not under a forced template, where the section's own bounds are the only ones: a
      // number engraved partway down a line is a word there, not the start of a verse.
      || (!this._forcedSections
        && Boolean(syllable.label) && !(sameSection && syllable.label === current.label))
      || (!sameSection && syllable.chordPositions[0] < current.lastChordPosition);

    const changesLine = !startsNewRun && ((!sameSection && (!this._continuesLyricLine(current.lyricLineId, lyricLineId)
      || current.isShared !== isShared)) || current.type !== type);
    // A stanza never breaks inside a word: where the line changes partway through one (a verse's
    // "Be-" finished by the "cause" every verse sings), the break moves back to where it began
    const opensWord = this._syllableStartsWord(syllable);
    const wordStart = changesLine && !opensWord
      ? current.syllables.findLastIndex(earlier => this._syllableStartsWord(earlier)) : -1;
    if (startsNewRun || (changesLine && opensWord) || wordStart > 0) {
      const carried = wordStart > 0 ? current.syllables.splice(wordStart) : [];
      if (carried.length) current.lastChordPosition = current.syllables.at(-1).chordPositions.at(-1);
      current = { lyricLineId: lyricLineId, type: type, lastChordPosition: -1, syllables: carried,
        sectionIndex: syllable.sectionIndex ?? null, label: syllable.label ?? null, isShared: isShared };
      runs.push(current);
    }
    current.syllables.push(syllable);
    current.lastChordPosition = syllable.chordPositions.at(-1);
  }
  return runs;
}

// Whether a line may begin on this syllable: it has to open a word, and which syllables do is
// settled once in _gatherSyllables rather than read off each one's own @wordpos, which an
// engraving can contradict. Falls back to the marking for syllables built without that pass.
// (_startsWord below answers the same question of a lyric element, before syllables exist.)
ChScore.prototype._syllableStartsWord = function (syllable) {
  return syllable?.startsWord ?? !['m', 't'].includes(syllable?.syls?.[0]?.wordpos);
}

// A pickup is the notes before a downbeat -- a word or two, never a line. The tests below
// bound themselves by it, in syllables actually sung rather than chord positions spanned, so
// held notes and rests between them don't count against it.
ChScore.prototype._maxPickupSyllables = 3;

// How long one lyric line can sing alone, where the verses are stacked, and still be one verse's
// own words -- a syllable or two where the others hold a note. Any longer and every verse is
// singing it: a chorus, or words closing each verse. Read by _normalizeLyricLineNumbers, which
// labels those words, _generateSectionsFromSimpleScore and _markSingleLineChordPositions.
ChScore.prototype._maxLoneSyllables = 3;

// Whether one line singing alone for this many syllables is every verse's words. A capital
// opening the run's first word says a new phrase starts there, a second, weaker signal that
// lets a run exactly _maxLoneSyllables long count; a language that doesn't mark phrases with
// case is left on the threshold.
ChScore.prototype._isSharedRun = function (syllableCount, firstLyricElement) {
  if (syllableCount > this._maxLoneSyllables) return true;
  if (syllableCount < this._maxLoneSyllables || !firstLyricElement) return false;
  const syl = firstLyricElement.querySelector('syl:not(:empty)');
  if (!syl || ['m', 't'].includes(syl.getAttribute('wordpos'))) return false;
  return this._opensWithCapital(syl.textContent);
}

// Start a stanza at either edge of a section the score plays more than once -- where it
// begins, and where the music after it takes over. On a
// complex-sections song nothing else marks that boundary: a chorus following a verse on the
// same lyric line, unlabelled and running forward, reads as more of the same verse. Kept out
// of _syllableStanzaRuns' own break rules because phrase starts are derived from the runs, so
// breaking there first hides the phrases that straddle the new boundary.
ChScore.prototype._splitRunsAtRepeatedSections = function (runs, phraseStarts) {
  const startsPhraseIn = (run, syllable) =>
    this._phraseStartsFor(phraseStarts, run).has(syllable.chordPositions[0]);

  const split = [];
  for (const run of runs) {
    // Where the boundaries could fall, before any is taken: whether one is real depends on how
    // much lyric the next one leaves it, which isn't known going forward.
    const candidates = [];
    let pieceStart = 0;
    for (let index = 1; index < run.syllables.length; index++) {
      // A section boundary is where the engraving repeats, not necessarily where a stanza
      // ends, so it is taken only when it also falls at a phrase boundary. The length test
      // rejects one opening after the verse's own upbeat ("To Be a Pioneer", 1989 CSB); the
      // phrase test rejects one opening mid-line ("Isaiah Said", HHC), and wants the boundary
      // exactly on a phrase start or on the syllable after a pickup that opens it -- a
      // pickup's worth of slack instead splits "A Child's Prayer" mid-line.
      // The pickup's worth of slack is for a boundary reached through a repeat, whose
      // opening word can be engraved before it. Nothing leads into the far edge, so a
      // syllable there that opens no phrase is the section's own ending running on.
      const opensStanza = startsPhraseIn(run, run.syllables[index])
        || (run.syllables[index].startsRepeatedSection
          && startsPhraseIn(run, run.syllables[index - 1]));
      if ((run.syllables[index].startsRepeatedSection || run.syllables[index].followsRepeatedSection)
        && index - pieceStart > this._maxPickupSyllables && opensStanza) {
        candidates.push(index);
        pieceStart = index;
      }
    }

    // A boundary opening a single line is the engraving coming round inside a stanza, not the
    // stanza ending -- "Close as a Quiet Prayer" (HHC) closes each verse with a repeat of
    // "Close as a quiet prayer." Read backwards, so each is measured against the next one
    // still standing, and kept as the cuts the pieces are sliced at.
    const cuts = [run.syllables.length];
    for (let at = candidates.length - 1; at >= 0; at--) {
      const opensALine = run.syllables
        .slice(candidates[at] + 1, cuts[0])
        .some(syllable => startsPhraseIn(run, syllable));
      if (opensALine) cuts.unshift(candidates[at]);
    }
    cuts.unshift(0);

    for (let cut = 0; cut + 1 < cuts.length; cut++) {
      const syllables = run.syllables.slice(cuts[cut], cuts[cut + 1]);
      if (syllables.length === 0) continue;
      split.push({ ...run, syllables: syllables,
        lastChordPosition: syllables.at(-1).chordPositions.at(-1) });
    }
  }
  return split;
}

// Cut out a chorus by its words where the sections don't mark it ("Gethsemane" starts its chorus
// on a pickup in the verse's section and ends it in the next): a passage sung twice to the same
// words over the same notes, grown while they agree. Taken only where both copies are phrases
// longer than a lone line, part company where the music does, aren't the verse's own refrain,
// and leave a verse besides. Not where the sections came first.
ChScore.prototype._splitRunsAtRepeatedWords = function (runs, phraseStarts) {
  const syllables = runs.flatMap(run => run.syllables);
  if (syllables.some(syllable => syllable.sectionType != null)) return runs;
  const runOf = new Map();
  for (const run of runs) for (const syllable of run.syllables) runOf.set(syllable, run);
  const words = syllables.map(syllable => this._foldedSyllable(syllable.text));
  const chordPositionOf = (index) => syllables[index].chordPositions[0];
  // Built on first use: most scores have no passage to ask about
  let melodyLyricElements = null;
  // A phrase opens at a stanza's start, and wherever the segmenter put one
  const opensPhrase = (index) => index <= 0 || index >= syllables.length
    || runOf.get(syllables[index]) !== runOf.get(syllables[index - 1])
    || this._phraseStartsFor(phraseStarts, runOf.get(syllables[index])).has(chordPositionOf(index));

  const byChordPosition = new Map();
  syllables.forEach((syllable, index) => {
    const chordPosition = chordPositionOf(index);
    if (!byChordPosition.has(chordPosition)) byChordPosition.set(chordPosition, []);
    byChordPosition.get(chordPosition).push(index);
  });
  const cuts = new Set();
  const chorusSyllables = new Set();
  const leadSyllables = new Set();
  const seen = new Set();
  for (const indices of byChordPosition.values()) {
    for (let a = 0; a < indices.length; a++) {
      for (let b = a + 1; b < indices.length; b++) {
        const [first, second] = [indices[a], indices[b]];
        if (seen.has(`${first}:${second}`) || !words[first] || words[first] !== words[second]) continue;
        let from = 0;
        while (first - from - 1 >= 0 && words[first - from - 1] && words[first - from - 1] === words[second - from - 1]) from++;
        let to = 0;
        while (first + to + 1 < second - from && second + to + 1 < syllables.length
          && words[first + to + 1] && words[first + to + 1] === words[second + to + 1]) to++;
        for (let k = -from; k <= to; k++) seen.add(`${first + k}:${second + k}`);
        // A chorus coming round parts company with itself where the music does, at the verses
        // either side. Words that change over the very notes they share are one passage sung
        // twice reworded ("Gethsemane" closes on "gave this gift" and then "gives"), not a return.
        const sameNotes = (x, y) => x >= 0 && y < syllables.length && chordPositionOf(x) === chordPositionOf(y);
        if (sameNotes(first - from - 1, second - from - 1) || sameNotes(first + to + 1, second + to + 1)) continue;
        // Words agreeing by chance before it ("could go." and "long ago.") are trimmed back to
        // where both copies open a phrase. Where they part company is where the chorus ends, so
        // that has to close a phrase as it is: words changing mid-phrase ("To lead me safely
        // home" and "To lead us") are one chorus reworded, not a return to cut out.
        let start = -from;
        // Unless one copy opens its phrase a pickup's length before the words agree ("So we
        // welcome" coming round to "We welcome" in "We Welcome You"): that lead-in is the
        // chorus's, and that copy starts there. Punctuation closing the word before it ("day.")
        // opens a phrase as surely as the segmenter does.
        const leadIn = (copy) => {
          for (let k = 1; k <= this._maxPickupSyllables && copy + start - k >= 0; k++) {
            const index = copy + start - k;
            if (opensPhrase(index)
              || this._patterns.phrasePunctuation.test(syllables[index - 1]?.text ?? '')) return k;
          }
          return 0;
        };
        const lead = { [first]: 0, [second]: 0 };
        if (opensPhrase(first + start) !== opensPhrase(second + start)) {
          const lagging = opensPhrase(first + start) ? second : first;
          lead[lagging] = leadIn(lagging);
        }
        if (!lead[first] && !lead[second]) {
          while (start <= to && !(opensPhrase(first + start) && opensPhrase(second + start))) start++;
        }
        if (!(opensPhrase(first + to + 1) && opensPhrase(second + to + 1))) continue;
        if (to - start + 1 <= 2 * this._maxLoneSyllables) continue;
        // The verse's refrain or not is a question about the music both copies share, not the
        // pickup and closing word either side of it, which can sit in the verse's sections
        let sharedFrom = Infinity;
        let sharedTo = -Infinity;
        for (let k = start; k <= to; k++) {
          if (chordPositionOf(first + k) !== chordPositionOf(second + k)) continue;
          sharedFrom = Math.min(sharedFrom, chordPositionOf(first + k));
          sharedTo = Math.max(sharedTo, chordPositionOf(first + k));
        }
        melodyLyricElements ??= this._melodyLyricElementIndex();
        if (this._isWithinVerse(sharedFrom, sharedTo, melodyLyricElements)) continue;
        for (const copy of [first, second]) {
          cuts.add(copy + start - lead[copy]);
          cuts.add(copy + to + 1);
          for (let k = start - lead[copy]; k <= to; k++) chorusSyllables.add(syllables[copy + k]);
          for (let k = start - lead[copy]; k < start; k++) leadSyllables.add(syllables[copy + k]);
        }
      }
    }
  }
  // A chorus is what the verses alternate with, so a song that is all one passage sung again
  // and again has none ("For Health and Strength")
  if (cuts.size === 0 || syllables.every(syllable => chorusSyllables.has(syllable))) return runs;

  const split = [];
  let offset = 0;
  for (const run of runs) {
    let pieceStart = 0;
    for (let index = 1; index <= run.syllables.length; index++) {
      if (index < run.syllables.length && !cuts.has(offset + index)) continue;
      const pieceSyllables = run.syllables.slice(pieceStart, index);
      const isChorus = pieceSyllables.every(syllable => chorusSyllables.has(syllable));
      split.push({ ...run, syllables: pieceSyllables,
        type: isChorus ? 'chorus' : run.type,
        lastChordPosition: pieceSyllables.at(-1).chordPositions.at(-1) });
      pieceStart = index;
    }
    offset += run.syllables.length;
  }
  // A lead-in closing one run opens the chorus the next one carries on ("So we" ending the verse
  // before the jump back to "welcome"), so the two are one stanza
  for (let index = split.length - 2; index >= 0; index--) {
    const [piece, next] = [split[index], split[index + 1]];
    if (piece.type !== 'chorus' || next.type !== 'chorus' || !leadSyllables.has(piece.syllables[0])) continue;
    split.splice(index, 2, { ...next, syllables: [...piece.syllables, ...next.syllables] });
  }
  return split;
}

// Join a chorus the score sings twice in a row back into one stanza: engraved once
// inside a repeat it arrives as two runs, the jump back being a stanza boundary everywhere
// else. The type matters -- a verse repeated the same way is numbered afresh instead, because
// a score counts its verses and sings its chorus through.
ChScore.prototype._mergeRepeatedChorusRuns = function (runs) {
  const textOf = (run) => this._foldedRunStream(run).stream;
  // Typed a chorus, or words labelled as every verse's that nothing has typed yet
  const isChorus = (run) => run.type === 'chorus' || (!run.type && run.isShared);

  // Sung over the same notes, starting where the other starts: the music played again
  const merged = [];
  for (const run of runs) {
    const previous = merged.at(-1);
    // To the same words, or reworded over the same music straight after, starting where it
    // starts ("Gethsemane" closes on its chorus twice, "gave this gift" and then "gives")
    if (previous && isChorus(run) && isChorus(previous)
      && ((previous.lyricLineId === run.lyricLineId && textOf(previous) === textOf(run))
        || previous.syllables[0]?.chordPositions[0] === run.syllables[0]?.chordPositions[0])) {
      previous.syllables.push(...run.syllables);
      previous.lastChordPosition = run.syllables.at(-1).chordPositions.at(-1);
      continue;
    }
    merged.push({ ...run, syllables: [...run.syllables] });
  }
  return merged;
}

// Fix pickup syllables that are grouped with the wrong section. Example: Teacher, Do You Love Me (Children’s Songbook)
ChScore.prototype._movePickupSyllables = function (runs, phraseStarts, syllables) {
  const sungChordPositions = new Set();
  for (const syllable of syllables) {
    for (const chordPosition of syllable.chordPositions) sungChordPositions.add(chordPosition);
  }

  // A run opens a phrase implicitly, and run boundaries never appear in phraseStarts, so a
  // verse entered through a repeat can be short of one ("Come with Me to Primary"). Only runs
  // on the same lyric line count -- another line opening is that verse's own start -- and
  // these are searched only, never used to call a run whole.
  const openingsByLyricLine = new Map();
  for (const run of runs) {
    const start = run.syllables[0]?.chordPositions[0];
    if (start == null) continue;
    if (!openingsByLyricLine.has(run.lyricLineId)) openingsByLyricLine.set(run.lyricLineId, new Set());
    openingsByLyricLine.get(run.lyricLineId).add(start);
  }
  // Scanned once, on the first move: almost no score moves a pickup at all
  let roundMarkersByChordPosition = null;

  for (let r = 1; r < runs.length; r++) {
    const previous = runs[r - 1];
    const run = runs[r];
    const firstChordPosition = run.syllables[0]?.chordPositions[0];
    // A run opening on a phrase start is whole; it was entered from the front
    const runPhraseStarts = this._phraseStartsFor(phraseStarts, run);
    if (firstChordPosition == null || runPhraseStarts.has(firstChordPosition)) continue;

    let phraseStart = null;
    const nearer = (candidate) => {
      if (candidate < firstChordPosition && (phraseStart === null || candidate > phraseStart)) {
        phraseStart = candidate;
      }
    };
    for (const candidate of runPhraseStarts) nearer(candidate);
    for (const candidate of openingsByLyricLine.get(run.lyricLineId) ?? []) nearer(candidate);
    if (phraseStart === null) continue;

    // What this run is missing of that phrase is what was sung ahead of it, in order: each
    // syllable moved back stands in for one of these positions
    const missing = [];
    for (let chordPosition = phraseStart; chordPosition < firstChordPosition; chordPosition++) {
      if (sungChordPositions.has(chordPosition)) missing.push(chordPosition);
    }
    if (missing.length === 0 || missing.length > this._maxPickupSyllables) continue;
    if (previous.syllables.length <= missing.length) continue;
    // A run smaller than the pickup it would claim is not a stanza opening but a fragment:
    // "Grandmother" engraves a pickup before each verse, and the last one belongs to a
    // fourth verse the song never sings, so filling it pulled "like you." backwards out of
    // the closing chorus. The same test already guards the run being drawn from.
    if (run.syllables.length <= missing.length) continue;

    const moved = previous.syllables.splice(-missing.length);
    // Standing in for a position means carrying its round marker -- the ➀ engraved over the
    // pickup, which is otherwise sung only on the first pass
    roundMarkersByChordPosition ??= this._getRoundMarkersByChordPosition();
    for (const [index, syllable] of moved.entries()) {
      syllable.roundMarker = syllable.roundMarker
        ?? roundMarkersByChordPosition.get(missing[index]) ?? null;
    }
    run.syllables.unshift(...moved);
    previous.lastChordPosition = previous.syllables.at(-1).chordPositions.at(-1);
  }
  return runs;
}

// A round's entry marks belong to the music rather than to one playthrough: every stanza opens
// at ➀ because every stanza is the same round begun again. The mark is engraved once, over the
// first pass's pickup, so a stanza whose own positions never come past it has nothing to read
// it from. Matched on the word the stanza opens with, so a stanza opening somewhere else is
// left alone; _movePickupSyllables covers the stanzas whose syllables it moves.
ChScore.prototype._carryRoundMarkersToRepeats = function (runs) {
  if (!this._scoreData.features?.hasRound) return;

  const markerByOpeningWord = new Map();
  for (const run of runs) {
    const first = run.syllables[0];
    if (!first || !this._syllableStartsWord(first)) continue;
    const opening = this._foldForMatching(first.text ?? '', 'remove');
    if (!opening) continue;
    if (first.roundMarker) {
      // The first stanza to open with this word is the one whose mark the rest read
      if (!markerByOpeningWord.has(opening)) markerByOpeningWord.set(opening, first.roundMarker);
    } else {
      first.roundMarker = markerByOpeningWord.get(opening) ?? null;
    }
  }
}

// Mark the runs everyone sings -- one lyric line where the verses are stacked, which is all
// a complex score says about its chorus. Not in a round or a two-part score, where stacked
// lines are voices singing at once. Marked rather than typed because the type takes part in
// how runs are split; _getLyricsFromSyllables types them once the stanzas are settled.
ChScore.prototype._markSingleLineRunsAsChorus = function (runs) {
  // Words labelled as every verse's that still stand as a stanza of their own, once a verse has
  // taken back the few closing it (_mergeSingleLineRuns), are a chorus -- stacked or not, and
  // whether the engraving labelled them or _normalizeLyricLineNumbers did. The refrain tests
  // after this can still read one as a refrain.
  for (const run of runs) {
    if (run.type || run.syllables.length === 0) continue;
    if (run.isShared) run.isChorus = true;
  }
  if (this._scoreData.features.hasTwoPartMelody || this._scoreData.features.hasRound) return;
  if (!this._scoreData.meiParsed.querySelector('verse:not([n="1"])')) return;
  // Something the verses sing to themselves has to be there for a chorus to alternate with
  if (!runs.some(run => run.syllables.some(syllable => !syllable.isSingleLine))) return;

  for (const run of runs) {
    if (run.type || run.syllables.length === 0) continue;
    if (run.syllables.every(syllable => syllable.isSingleLine)) run.isChorus = true;
  }
}

// A passage engraved with one lyric line -- a second ending, a coda lead-in -- carries one
// line because everyone sings the same words there, not because they belong to verse 1. The
// line number changing at its edge ends the run, stranding those words in a stanza of their
// own ("Teacher, Do You Love Me?"); give them back, up to the phrase start where the next
// section's words begin. Only where the music runs straight through: a jump back into a
// repeat is a real stanza break, and so is a labelled or section-starting syllable.
ChScore.prototype._mergeSingleLineRuns = function (runs, phraseStarts) {
  // In a two-part score the stacked lines are parts singing at once, not a verse's
  // alternatives, so a later single-line passage isn't the two of them converging and
  // the sibling-line test below doesn't mean what it means elsewhere.
  if (this._scoreData.features.hasTwoPartMelody) return runs;

  // Min and max rather than first and last: a run that was handed a pickup opens on the
  // chord position that pickup was engraved at, which is later than everything after it.
  // Only each syllable's own position counts -- a syllable held across a jump collects
  // the silent positions that follow it, which would otherwise stretch the run's span
  // over music it never sang and make it a sibling of everything.
  const spanOf = (run) => {
    let start = Infinity;
    let end = -Infinity;
    for (const syllable of run.syllables) {
      const chordPosition = syllable.chordPositions[0];
      if (chordPosition == null) continue;
      if (chordPosition < start) start = chordPosition;
      if (chordPosition > end) end = chordPosition;
    }
    return [start, end];
  };

  for (let r = 1; r < runs.length; r++) {
    const previous = runs[r - 1];
    const run = runs[r];
    const first = run.syllables[0];
    const previousLast = previous.syllables.at(-1);
    if (!first || !previousLast) continue;
    if (first.chordPositions[0] <= previousLast.chordPositions.at(-1)) continue;
    // A run that asserts nothing of its own -- no verse number, no section boundary, and
    // too short to hold a phrase -- is the previous stanza still going, whatever type it
    // was given by default. "Grandmother" closes its last chorus on "you.", engraved in a
    // third ending and so on the third verse's lyric line, which starts a run the type test
    // below would otherwise refuse to give back.
    const assertsNothing = !first.label && !first.startsSection && !first.startsRepeatedSection
      && run.syllables.length < this._maxPickupSyllables;
    // Unless it leads into the run after it, sung just before playback jumps back to it: that
    // is the next verse's pickup ("I'm" in a first ending, "I'm Trying to Be like Jesus"), which
    // _mergePickupRuns gives to that verse
    if (assertsNothing && this._isPickupFragment(run, runs[r + 1])) continue;
    const sameLine = previous.lyricLineId === run.lyricLineId && previous.isShared === run.isShared;
    if (!assertsNothing && (previous.type !== run.type || sameLine)) continue;
    if (first.label || first.startsSection || first.startsRepeatedSection) continue;

    // A word is never cut across two stanzas, whoever's line each half sits on. Read off
    // the syllable that opened the word, not the one closing it: a score can mark the
    // closing half `single` where the opening half says `begin`.
    const continuesWord = ['i', 'm'].includes(previousLast.syls?.at(-1)?.wordpos);

    // A chorus after a verse has this same "forward, new lyric line" shape and must not
    // be swallowed. What separates them is whose line it is: a second ending reuses one
    // of the lines already stacked on the verse it follows -- everyone converges onto it
    // -- where a chorus is engraved on a line of its own, belonging to no verse. So the
    // passage continues the verse only if its line is one the verse's own music carries.
    // (The first syllable being a phrase start can't tell them apart: a run boundary is
    // an implicit phrase start and never appears in the set.)
    const [previousStart, previousEnd] = spanOf(previous);
    const siblingLineIds = new Set(runs
      .filter(other => other !== previous && other !== run)
      .filter(other => {
        const [start, end] = spanOf(other);
        return start <= previousEnd && previousStart <= end;
      })
      .map(other => other.lyricLineId));
    // A fragment asserting nothing needs no sibling line to vouch for it: it is not a
    // passage everyone converges onto, it is a word or two left over from the one before.
    // Words labelled as every verse's are a line of their own, however they're numbered
    const isSibling = !run.isShared && siblingLineIds.has(run.lyricLineId);
    if (!continuesWord && !assertsNothing && !isSibling) continue;

    // Where the next section's words start. A run with none of its own opens no section
    // -- it is all continuation -- so it joins the verse whole; the empty run left behind
    // is dropped below. What keeps that from swallowing a chorus is the sibling-line test
    // above, not the presence of a phrase start here.
    let end = 1;
    while (end < run.syllables.length
      && !this._phraseStartsFor(phraseStarts, run).has(run.syllables[end].chordPositions[0])) end += 1;

    previous.syllables.push(...run.syllables.splice(0, end));
    previous.lastChordPosition = previous.syllables.at(-1).chordPositions.at(-1);
  }
  return runs.filter(run => run.syllables.length > 0);
}

// Build lyric stanzas from score syllables, when no lyrics are provided
ChScore.prototype._getLyricsFromSyllables = function (syllables) {
  // Where this score's hyphenated words come from, least authoritative first: the hard-coded
  // list is a guess about the language, the caller's list is a better one, and the score's own
  // printed title and lyrics are evidence about this song. Spread in that order, so each beats
  // the one before it. The hard-coded list is the same every time, so its table is built once
  // per language and shared -- with an auto-built list of thousands of words, rebuilding it per
  // score is the whole cost of hyphenation.
  const lang = this._scoreData.scoreMetadata.lang;
  if (!ChScore.prototype._builtInHyphenPositions.has(lang)) {
    ChScore.prototype._builtInHyphenPositions.set(
      lang, this._hyphenPositionsTable(this._hyphenatedWords[lang] ?? []));
  }
  const printed = this._hyphenPositionsTable([], [this._scoreData.scoreMetadata.title,
    ...this._stanzaTextBlocks().map(block => block.html)].filter(Boolean));
  this._scoreData.hyphenPositions = {
    ...ChScore.prototype._builtInHyphenPositions.get(lang),
    ...this._hyphenPositionsTable(this._scoreData.hyphenatedWords),
    ...printed,
  };
  // Told apart here rather than inferred later: a reader deciding whether to trust a restored
  // hyphen weighs printed evidence differently from a word list's guess.
  this._scoreData.printedHyphenWords = new Set(Object.keys(printed));

  const provisionalRuns = this._syllableStanzaRuns(syllables);
  // Phrase starts come from the runs as engraved; both passes below read them to decide
  // where a verse actually began and ended, so they have to follow rather than precede
  // them. Pickups move first: shedding a trailing pickup is what can leave a run that is
  // pure continuation, which is what the merge then hands back to the verse.
  const phraseStarts = this._getPhraseStartsByStaff(syllables, provisionalRuns);
  const sectionRuns = this._splitRunsAtRepeatedWords(
    this._splitRunsAtRepeatedSections(provisionalRuns, phraseStarts), phraseStarts);
  const wholeChoruses = this._mergeRepeatedChorusRuns(sectionRuns);
  const withPickups = this._movePickupSyllables(wholeChoruses, phraseStarts, syllables);
  const runs = this._mergeSingleLineRuns(withPickups, phraseStarts);
  this._markSingleLineRunsAsChorus(runs);
  this._carryRoundMarkersToRepeats(runs);

  // Segmented again over the stanzas that came out rather than the ones that went in: the
  // passes above cut and join runs, so the earlier walk was dividing stanzas that no longer
  // exist. A caller's lyricLinesTemplate speaks here and not on that walk -- it says where a
  // stanza's lines divide, not where the stanzas are, and the passes between the two walks
  // read phrase starts to decide what is one stanza.
  this._resolveLyricLinesTemplateFunction(runs);
  const finalPhraseStarts = this._getPhraseStartsByStaff(syllables, runs, { applyTemplate: true });

  // Where the lines broke, for the template reported once the stanzas settle. Taken from
  // what each lyric line asked for rather than from emission, because that is the point a
  // supplied template replaces -- one derived here and handed back re-enters the same walk.
  // `singers` is who sang each position at all, which is what tells a break every verse
  // there takes from one only some of them do (see _lyricLineBreakEntries).
  const singers = new Map();
  for (const run of runs) {
    for (const syllable of run.syllables) {
      this._addToSetMap(singers, syllable.chordPositions[0], run.lyricLineId ?? '');
    }
  }
  const breakers = new Map();
  for (const [lyricLineId, asked] of finalPhraseStarts.askedByLine) {
    for (const chordPosition of asked) this._addToSetMap(breakers, chordPosition, lyricLineId);
  }
  // Filled as the words are built below, where a template's optional breaks are written
  const optionalBreakers = new Map();
  this._scoreData.lyricLineBreaks = { breakers: breakers, singers: singers, optional: optionalBreakers };

  // Pickups join the verse they lead into before the words are built, so a word split across
  // the two ("A-" in a first ending, "quí" after the repeat) is one word. Where they join is
  // not a line break: the pickup opens the verse's first line.
  const pickupJoins = new Set();
  const stanzaRuns = this._mergePickupRuns(runs, pickupJoins);

  // Walk the syllables in the order they're sung
  const built = [];
  let current = null;
  let builder = null;
  let runPhraseStarts = null;
  let runOptionalBreaks = null;
  for (const run of stanzaRuns) for (const [index, syllable] of run.syllables.entries()) {
    if (index === 0) {
      runPhraseStarts = this._alignPhraseStartsToRun(finalPhraseStarts, run);
      runOptionalBreaks = finalPhraseStarts.optionalByLine.get(run.lyricLineId ?? '') ?? new Set();
    }
    const chordPosition = syllable.chordPositions[0];
    const label = syllable.label ?? null;

    if (index === 0) {
      current = this._newLyricStanza(
        run.lyricLineId, run.type, label, syllable.expandedChordPositions[0]);
      current.isChorus = run.isChorus ?? false;
      current.isShared = run.isShared ?? false;
      builder = this._wordBuilder();
      built.push({ stanza: current, builder: builder });
    } else if (runPhraseStarts.has(chordPosition) && !pickupJoins.has(syllable)) {
      builder.breakLine();
    } else if (runOptionalBreaks.has(chordPosition) && this._syllableStartsWord(syllable)) {
      // A template's optional break: the word before it may end the line (<wbr>)
      builder.addWordBreak();
      this._addToSetMap(optionalBreakers, chordPosition, run.lyricLineId ?? '');
    }

    // The lyric elements this stanza's words were read off. Kept so the section paired
    // with the stanza can name them directly; deriving that link again from chord
    // positions leaves out any stanza whose range came out degenerate.
    if (syllable.lyricElement) current.lyricElements.push(syllable.lyricElement);

    // A round marker is the engraving naming where the next voice comes in, so the part it
    // marks starts a line of its own -- the one place a line break is stated outright
    // rather than inferred. Harmless at the top of a stanza, where there is no line yet.
    if (syllable.roundMarker) {
      builder.breakLine();
      builder.addRoundMarker(syllable.roundMarker);
    }

    // The syllables as engraved, carried over from _extractLyricStanzas, which
    // read them off the lyric element: @wordpos is what joins them into words
    const syls = syllable.syls ?? [];
    const marker = this._syllableMarker(syllable);
    // A dash held where another verse sings writes nothing; one elided onto a word ("hinaus –")
    // is the word's punctuation, and stays
    if (syls.length === 0) {
      builder.add(syllable.text, null, false, false, marker);
    } else if (!syls.every(syl => this._patterns.holdDash.test(syl.text.trim()))) {
      // The marker names the syllable, so it goes on the first syl only -- the rest are
      // the same syllable's remaining text
      for (const [sylIndex, syl] of syls.entries()) {
        builder.add(syl.text, syl.wordpos, syl.italic, syl.bold, sylIndex === 0 ? marker : null, syl.hyphen);
      }
    }
    if (syls.some(syl => syl.wordBreak)) builder.addWordBreak();

    // A label reached mid-stanza names the stanza; it doesn't start a new one
    if (label && !current.marker) current.marker = label;

    // Record where the stanza is actually sung, on the line each syllable is sung from. A
    // syllable held over a jump back collects positions nothing sings -- a position another
    // verse sings starts a syllable of its own -- so they are this stanza's, played after its
    // last word.
    for (const run of syllable.chordPositionRuns) {
      this._addChordPositionRun(current.chordPositionRanges, run,
        syllable.lyricLineIds ?? [], this._scoreData.staffNumbers);
    }
    current.expandedChordPositions[1] = syllable.expandedChordPositions.at(-1) + 1;
  }

  // Join each stanza's words once it's complete, rather than on every syllable
  for (const { stanza, builder: words } of built) {
    stanza.lyricsText = this._applyFindReplace(words.text());
    stanza.lyricsAnnotated = this._applyFindReplace(words.annotatedText());
    stanza.lyricWords = words.records();
  }

  let stanzas = built.map(entry => entry.stanza);

  // A refrain belongs to the verse before it, as that verse's last line. Only where the
  // sections are built from these stanzas: where they came first, each stanza is paired
  // with the section it was read from, and merging two would leave one wordless.
  const fromSections = syllables.some(syllable => syllable.sectionType != null);
  const isChorus = (stanza) => stanza.isChorus || stanza.type === 'chorus';
  if (!fromSections) {
    const doubleBars = this._doubleBarChordPositions();
    // A song gives its repeated passage one reading throughout, so a last copy extended by a
    // tag is still the verse's tail rather than a chorus of its own. A refrain matches its
    // own text here, so this covers the plain case too.
    const refrainTexts = stanzas
      .filter(stanza => isChorus(stanza) && this._isRefrain(stanza, doubleBars))
      .map(stanza => stanza.lyricsText);
    const withRefrains = [];
    for (const stanza of stanzas) {
      const previous = withRefrains.at(-1);
      if (previous && !isChorus(previous) && isChorus(stanza)
        && refrainTexts.some(refrain => stanza.lyricsText?.startsWith(refrain))) {
        previous.lyricsText = `${previous.lyricsText}\n${stanza.lyricsText}`.trim();
        previous.lyricsAnnotated = `${previous.lyricsAnnotated}\n${stanza.lyricsAnnotated}`.trim();
        previous.lyricWords = [...(previous.lyricWords ?? []), ...(stanza.lyricWords ?? [])];
        for (const range of stanza.chordPositionRanges) {
          this._addChordPositionRun(previous.chordPositionRanges, [range.start, range.end],
            range.lyricLineIds, range.staffNumbers);
        }
        previous.lyricElements.push(...stanza.lyricElements);
        if (stanza.expandedChordPositions.length) {
          previous.expandedChordPositions[1] = stanza.expandedChordPositions.at(-1);
        }
        continue;
      }
      withRefrains.push(stanza);
    }
    stanzas = withRefrains;
  }

  // A passage everyone sings, sung again in the same words, is the chorus. One lyric line
  // alone doesn't say it: a later verse engraved after the stacked ones is on its own line
  // too ("Did Jesus Really Live Again?"), and is sung once where a chorus comes back.
  const timesSung = this._timesSungByText(stanzas);
  // Starts with those words rather than says exactly those words: a last chorus extended
  // by a tag would never match its siblings on an exact count.
  const repeated = [...timesSung].filter(([, count]) => count > 1).map(([text]) => text);
  // Words labelled as every verse's come back by being labelled again, reworded or not ("My
  // Covenants" changes its last chorus)
  const labelledComesBack = stanzas.filter(stanza => stanza.isShared).length > 1;
  // Or sung again over the same notes, however it is reworded ("Teacher, Do You Love Me?"
  // leads "me" safely home the first time and "us" the second): most of the notes either
  // stanza is sung to, the other is sung to as well
  const notesOf = new Map(stanzas.map(stanza => [stanza, new Set(stanza.chordPositionRanges
    .flatMap(({ start, end }) => Array.from({ length: end - start }, (_, offset) => start + offset)))]));
  const sameNotes = (stanza, other) => {
    const [notes, otherNotes] = [notesOf.get(stanza), notesOf.get(other)];
    let shared = 0;
    for (const chordPosition of notes) if (otherNotes.has(chordPosition)) shared++;
    return shared >= 0.75 * Math.min(notes.size, otherNotes.size);
  };
  const chorusStanzas = stanzas.filter(stanza =>
    !stanza.type && stanza.isChorus && stanza.lyricsText
    && ((stanza.isShared && labelledComesBack)
      || repeated.some(text => stanza.lyricsText.startsWith(text))
      || stanzas.some(other => other !== stanza && other.isChorus && !other.type && sameNotes(stanza, other))));
  // A chorus is what the verses alternate with, so a song that is all chorus is none:
  // in a round every voice sings the same words, and they are the verse
  if (chorusStanzas.length < stanzas.length) {
    for (const stanza of chorusStanzas) stanza.type = 'chorus';
  }
  // And one sung over the same notes as another on another lyric line is one of the verses
  // stacked there, numbered or not (the teacher's two in "Teacher, Do You Love Me?")
  for (const stanza of stanzas) {
    if (stanza.type || stanza.isChorus || !stanza.lyricsText) continue;
    if (stanzas.some(other => other !== stanza && other.lyricLineIds[0] !== stanza.lyricLineIds[0]
      && !other.isChorus && sameNotes(stanza, other))) stanza.type = 'verse';
  }
  // Where a score numbers no verses of its own, the derived verses are numbered in the order
  // they are sung. The lyric line a stanza was read from cannot say it: a passage sung twice
  // is read from the same line both times, and is verses 1 and 2.
  const hasInlineVerseNumbers = this._scoreData.features?.hasInlineVerseNumbers;
  let verseCounter = 0;
  for (const stanza of stanzas) {
    stanza.name = this._stanzaName(stanza);
    if (hasInlineVerseNumbers || stanza.type !== 'verse' || stanza.marker) continue;
    stanza.marker = String(++verseCounter);
    stanza.name = `Verse ${stanza.marker}`;
  }
  return stanzas;
}

// Languages whose hymn texts leave about half their lines uncapitalized, and what `capital`
// is worth there as a share of its usual weight.
const CH_LOW_CAPITAL_LANGUAGES = new Set(['es', 'de', 'it', 'mg', 'ru']);
const CH_LOW_CAPITAL_SHARE = 0.5;

// What each phrase-start signal is worth in this score. Four layers, in the order they
// apply: the general table, the language's share of `capital`, a caller's overrides, the rates.
ChScore.prototype._weights = function (rates = null) {
  const overrides = this._phraseWeightOverrides ?? null;
  // Memoized per language and per override set. `rates` are known only to the scoring walk;
  // the callers reading a cost rather than a signal ask without them, inside loops.
  const lang = this._scoreData?.scoreMetadata?.lang ?? null;
  const memo = this._resolvedWeights;
  if (!rates && memo?.overrides === overrides && memo?.lang === lang) return memo.weights;

  // 1. Fitted on the training half of the English corpus. Text carries most of it; `fermata`
  // and `barLine` are for repertoire that marks its phrases, not for what they earn here.
  const generalWeights = {
    punctuation: 1.0, capital: 1.5, gap: 0.8,
    fermata: 0.4, barLine: 0.6, beatPhase: 0.5,
    printedLine: 0.8, systemBreak: 0.25,
    // Negative: evidence against breaking here, not for it
    functionWord: -0.4,
    // What a break has to be worth to be taken at all, and what a line straying from the
    // song's typical length costs per syllable
    breakCost: 1.9, lengthCost: 0.3,
    // What each syllable short of a comfortable line costs. A cost rather than a floor, so
    // strong evidence can buy a short line ("Evermore!") and weak evidence still can't.
    shortLineCost: 1.0,
    // How much better a neighbouring syllable has to look, to one verse's own words, before
    // that verse moves off the break its staff agreed on (see _alignPhraseStartsToRun)
    verseShiftMargin: 1.5,
    // Below this, a verse has no evidence of its own at a break another verse asked for,
    // and declines it rather than dividing where its own words don't
    foreignBreakFloor: 0.5,
    // What a short closing line costs, as a share of the above: a closing tag is a real form
    finalShortLineCost: 0.4,
    // How much of `breakCost` a score is let off for a signal it cannot give at all (step 4)
    absentSignalRelief: 0.5,
  };

  // 2. In these languages `capital` both misses breaks and lands on proper nouns, so it is
  // worth a share of its usual weight -- a share, so a caller zeroing it still gets zero.
  const weights = Object.assign({}, generalWeights);
  if (CH_LOW_CAPITAL_LANGUAGES.has(lang)) weights.capital *= CH_LOW_CAPITAL_SHARE;
  // 3. The seam for a caller segmenting with weights of its own -- the phrase diagnostics,
  // measuring one signal at a time, and the tuning sweeps
  Object.assign(weights, overrides ?? {});

  if (!rates) {
    this._resolvedWeights = { overrides: overrides, lang: lang, weights: weights };
    return weights;
  }

  // 4. A signal firing at almost every word start, or at almost none, says nothing about where
  // phrases begin. A rate near 1/8 is the informative case, falling to 0 at either extreme.
  const informativeness = (rate) =>
    (rate <= 0.01 || rate >= 0.75) ? 0 : Math.min(1, (0.75 - rate) / 0.6);

  const calibrated = Object.assign({}, weights);
  for (const signal of ['capital', 'punctuation']) {
    calibrated[signal] = weights[signal] * informativeness(rates[signal] ?? 0);
  }

  // `breakCost` is a share of what this score can offer, so a score that marks no phrases with
  // case or punctuation isn't held to a threshold its remaining signals could never clear.
  const musicalWeight = weights.gap + weights.fermata + weights.barLine
    + weights.beatPhase + weights.printedLine + weights.systemBreak;
  const textWeight = weights.capital + weights.punctuation;
  // Only a signal the score gives no evidence for is discounted; one firing at an ordinary
  // rate keeps its share, since the weights were fitted with it in hand.
  const available = (signal) => (calibrated[signal] > 0 ? weights[signal] : 0);
  const availableRatio = (available('capital') + available('punctuation') + musicalWeight)
    / (textWeight + musicalWeight);
  calibrated.breakCost = weights.breakCost
    * (1 - weights.absentSignalRelief * (1 - availableRatio));

  return calibrated;
}

// Ordinal numbers spelled out, for an instruction naming a verse in words rather than a digit
// ("Chorus after fourth verse:" in "O Thou Rock of Our Salvation"), 1-13. A form's position in the list is the
// number it stands for, and every spelling of it is listed: masculine and feminine, the
// shortened "primer" and "tercer", and Spanish's classical "undécimo" beside "decimoprimero".
// A written ordinal ("4th", "1er", "2e", "1º") needs no entry: its digit is read first. A
// language with no entry reads no spelled-out number. From python-scripture-lookup's
// ordinal_words.
ChScore.prototype._ordinalWords = {
  en: [
    ['first'], ['second'], ['third'], ['fourth'], ['fifth'], ['sixth'], ['seventh'], ['eighth'],
    ['ninth'], ['tenth'], ['eleventh'], ['twelfth'], ['thirteenth'],
  ],
  fr: [
    ['premier', 'première'], ['deuxième', 'second', 'seconde'], ['troisième'], ['quatrième'],
    ['cinquième'], ['sixième'], ['septième'], ['huitième'], ['neuvième'], ['dixième'], ['onzième'],
    ['douzième'], ['treizième'],
  ],
  es: [
    ['primero', 'primer', 'primera'], ['segundo', 'segunda'], ['tercero', 'tercer', 'tercera'],
    ['cuarto', 'cuarta'], ['quinto', 'quinta'], ['sexto', 'sexta'], ['séptimo', 'séptima'],
    ['octavo', 'octava'], ['noveno', 'novena'], ['décimo', 'décima'],
    ['undécimo', 'undécima', 'decimoprimero', 'decimoprimera', 'decimoprimer', 'décimo primero',
      'décima primera', 'décimo primer'],
    ['duodécimo', 'duodécima', 'decimosegundo', 'decimosegunda', 'décimo segundo', 'décima segunda'],
    ['decimotercero', 'decimotercera', 'decimotercer', 'décimo tercero', 'décima tercera',
      'décimo tercer'],
  ],
  pt: [
    ['primeiro', 'primeira'], ['segundo', 'segunda'], ['terceiro', 'terceira'], ['quarto', 'quarta'],
    ['quinto', 'quinta'], ['sexto', 'sexta'], ['sétimo', 'sétima'], ['oitavo', 'oitava'],
    ['nono', 'nona'], ['décimo', 'décima'],
    ['décimo primeiro', 'décima primeira', 'undécimo', 'undécima'],
    ['décimo segundo', 'décima segunda', 'duodécimo', 'duodécima'],
    ['décimo terceiro', 'décima terceira'],
  ],
};

ChScore.prototype._phraseFunctionWords = {
  en: new Set(['a', 'an', 'the', 'and', 'or', 'nor', 'but',
    // Possessive determiners
    'my', 'thy', 'your', 'our', 'their', 'his', 'her', 'its', 'whose',
    'i’m', 'i’ll', 'you’re', 'you’ll', 'we’re', 'we’ll', 'they’re', 'they’ll',
    'very', 'every', 'ev’ry',
    // Prepositions that cannot close a line
    'of', 'to', 'with', 'as', 'from', 'unto', 'into']),
};

// Phrases used only in attributions
ChScore.prototype._attributionWords = {
  _any: [
    '(c)', 'all rights reserved', 'arranged by', 'artist:', 'ascap', 'ccli', 'copr.',
    'copyright', 'creative commons', 'inc.', 'intellectual reserve', 'music:', 'non-commercial',
    'noncommercial', 'produced by', 'public domain', 'sesac', 'socan', 'text:', '©', '℗',
  ],
  ar: [
    'الموسيقى:', 'النص والموسيقى:', 'النص:',
  ],
  bg: [
    'всички права запазени', 'музика:',
    'тази бележка трябва да бъде включена на всяко направено копие', 'текст и музика:', 'текст:',
  ],
  bi: [
    'myusek:', 'ol tok mo myusek:', 'ol tok:',
  ],
  bik: [
    'musika:', 'texto asin musika:', 'texto:',
  ],
  ceb: [
    'dili pangnegosyo nga paggamit sa simbahan o', 'kini nga pahibalo kinahanglang',
    'mga pulong ug musika:', 'mga pulong:', 'musika:', 'tanang mga katungod gigahin', 'teksto:',
  ],
  cmn: [
    'words and', '曲：', '演出者：', '演唱者：', '監製：', '編曲：', '编曲：', '詞/曲：', '詞曲：', '詞與曲：', '詞：', '词与曲：',
    '词曲：', '词：',
  ],
  cs: [
    'aranže:', 'hudba:', 'produkce:', 'slova a hudba:',
    'tato píseň může být kopírována pro příležitostné, nekomerční použití v církvi nebo v rodině',
    'toto sdělení musí být uvedeno na každé pořízené kopii', 'všechna práva vyhrazena',
  ],
  da: [
    'alle rettigheder forbeholdes', 'arrangement:',
    'denne sang kan kopieres til lejlighedsvis, ikke-kommercielt brug i kirke og hjem',
    'denne tekst skal medtages på alle kopier', 'denne tekst skal stå på alle kopier', 'musik:',
    'tekst og musik:', 'tekst:',
  ],
  de: [
    'alle rechte vorbehalten', 'arrangement:', 'audioproduktion:', 'bearb.:', 'bearbeitung:',
    'das lied darf für den gelegentlichen, nichtkommerziellen gebrauch in kirche und familie vervielfältigt werden',
    'jede kopie muss diesen hinweis enthalten', 'künstler:', 'musik:', 'satz:',
    'text und musik:',
  ],
  el: [
    'mουσική:', 'κείμενο και μουσική:', 'κείμενο:', 'λόγια και μουσική:', 'λόγια:', 'μουσική:',
  ],
  en: [
    'accompanist:', 'adapt.:', 'arr. by', 'arrangement:', 'arranger:', 'artists:',
    'choir director:', 'conductor:', 'lyrics:', 'making copies',
    'making copies of this music for use within the church is permitted',
    'may be copied for incidental, noncommercial', 'music arr', 'music by', 'on each copy made',
    'original french text:', 'producer:', 'text and music:', 'text by', 'trans.:',
    'translated text:', 'tune name:', 'tune:', 'used by permission', 'words and music:',
    'words by', 'words:',
  ],
  es: [
    'arr:', 'arrangement:', 'arreglo:', 'artista:', 'artistas:', 'artists:',
    'en todas las copias', 'esta canción se puede copiar para', 'letra y música:', 'letra:',
    'música:', 'para voz y guitarra', 'producido:', 'text and music:',
    'todos los derechos reservados', 'words and music:', 'words:',
  ],
  et: [
    'laulu võib paljundada kirikus ja kodus kasutamiseks', 'muusika:',
    'see teave peab oleme märgitud igale koopiale', 'sõnad ja muusika:', 'sõnad ja viis:',
    'sõnad:', 'viis:',
  ],
  eu: [
    'musika:', 'testua eta musika:', 'testua:',
  ],
  fi: [
    'ei-kaupalliseen käyttöön kirkossa tai kotona', 'kaikki oikeudet pidätetään',
    'sanat ja sävel:', 'sanat:', 'sävel:', 'tämä huomautus on liitettävä jokaiseen kopioon',
  ],
  fj: [
    'ikabakaba:', 'kabakaba:', 'na notisi oqo e dodonu me na tiko ena vei ilavelave kece e caka',
    'qaqana kei na ikabakaba:', 'qaqana kei na kabakaba:', 'qaqana:',
  ],
  fr: [
    'arrangement:', 'arranger:', 'arrangeur:', 'artiste:', 'artistes:', 'artists:',
    'ce chant peut être copié pour une utilisation ponctuelle, non commerciale, pour usage personnel ou dans le cadre de l’eglise',
    'cet avertissement doit figurer sur chaque copie',
    'cet avertissement doit être porté sur chaque copie', 'chant et guitare', 'd’après le',
    'musique:', 'paroles et musique:', 'paroles:', 'producer:', 'producteur:',
    'tous droits réservés', 'traduction française', 'words and music:', 'words:',
  ],
  gil: [
    'taekana ao',
  ],
  hil: [
    'lanton:', 'texto kag lanton:', 'texto:',
  ],
  hmn: [
    'cov lus thiab suab nkauj:', 'cov lus:', 'suab nkauj:',
  ],
  hr: [
    'aranžman:', 'glazba:', 'naziv melodije:',
    'ova pjesma smije se umnažati za povremenu, nekomercijalnu kućnu i crkvenu uporabu',
    'rijeçi i glazba:', 'riječi i glazba:', 'riječi originala:', 'riječi:',
    'svaki načinjeni primjerak mora sadržavati ovo upozorenje', 'tekst i glazba:', 'tekst:',
  ],
  ht: [
    'mizik:', 'pawòl ak mizik:', 'tèks ak mizik:', 'tèks:',
  ],
  hu: [
    'elrendezés:', 'eredeti szöveg és zene:',
    'erről a dalról készíthető másolat esetenkénti, nem kereskedelmi',
    'ezt a megjegyzést minden másolaton fel kell tüntetni!', 'szöveg és zene:', 'szöveg:',
    'zene és szöveg:', 'zene:', 'énekes:', 'énekesek:',
  ],
  hy: [
    'այս երգը կարող է բազմացվել միայն առանձին դեպքերում` ոչ առևտրային նպատակներով՝ եկեղեցում կամ տանը օգտագործելու համար',
    'երաժշտություն՝', 'խոսք և երաժշտություն՝', 'խոսք՝', 'մշակումը՝',
  ],
  id: [
    'biduanita:', 'lirik dan musik:', 'musik:',
    'nyanyian ini boleh dikopi untuk penggunaan insidental dan nonkomersial di gereja atau di rumah',
    'nyanyian ini boleh disalin untuk penggunaan tertentu, di rumah atau di gereja yang non-komersial',
    'pernyataan ini harus disertakan pada setiap', 'teks dan musik:', 'teks:',
    'terjemahan bahasa',
  ],
  ig: [
    'egwu:', 'isi-okwu na egwu:', 'isi-okwu:', 'isiokwu:',
  ],
  ilo: [
    'balikas ken musika:', 'balikas:', 'musika:',
  ],
  is: [
    'lag og texti:', 'lag:', 'texti:', 'íslensk þýðing:', 'þennan söng má afrita til nota',
    'þessi athugasemd skal fylgja hverju afriti',
  ],
  it: [
    'arranger:', 'arrangiamento:', 'artista:', 'artisti:', 'musica:',
    'per uso occasionale, non a scopo di lucro, in chiesa o in famiglia', 'producer:',
    'questo avviso deve essere riportato su ogni copia', 'testo e musica:', 'testo:',
    'tutti i diritti riservati',
  ],
  ja: [
    'words and music:', '原題：', '和声：', '教会あるいは家庭における一時的または非営利目的の使用に限り， この表示を含めて複製することを許可する', '曲：',
    '歌手：', '編曲：', '詞·曲：', '詞と曲：', '詞・曲：', '詞：', '詩：',
  ],
  ka: [
    'მუსიკა:', 'სიტყვები და მუსიკა:', 'სიტყვები:',
  ],
  kek: [
    'naru risinkil reetalil re roksinkil saʼ iglees malaj saʼ ochoch chi inkʼaʼ patzʼbʼil xtzʼaq',
    'raatinul ut xyaabʼal:', 'raatinul:', 'xyaabʼal:',
  ],
  km: [
    'arranged:', 'produced:', 'និពន្ធទំនុកច្រៀង និង', 'និពន្ធទំនុកច្រៀង ៖', 'និពន្ធបទភ្លេង ៖',
  ],
  ko: [
    '가사:', '노래:', '배열:', '보컬, 기타', '성부 작성:', '음악:', '음악프로듀서:', '작곡:', '작사 및 작곡:', '작사 작곡:',
    '작사(영어) 및', '작사, 작곡:', '작사:', '편곡:', '한국어 번역',
  ],
  kos: [
    'ohn:', 'sifwen kahs ac ohn:', 'sifwen kahs:',
  ],
  ln: [
    'maloba mpe miziki:', 'maloba:', 'miziki:',
  ],
  lo: [
    'ທຳນອງ:',
  ],
  lt: [
    'muzika:', 'nekomerciniam naudojimui bažnyčioje ar namuose',
    'ši pastaba turi būti ant kiekvienos kopijos', 'žodžiai ir muzika:', 'žodžiai:',
  ],
  lv: [
    'dziesmu atļauts pavairot vienīgi nekomerciālai lietošanai baznīcā un mājās', 'mūzika:',
    'vārdi un mūzika:', 'vārdi:',
    'šo dziesmu drīkst pavairot un izmantot baznīcā vai mājās nekomerciālos nolūkos',
  ],
  mg: [
    'dikanteny amin’ny', 'feony:',
    'ity fanamarihana ity dia tsy maintsy avoaka eo amin’ny tahadika tsirairay izay atao',
    'ity hira ity dia azo adika raha sendra ampiasaina ao', 'tonony sy feony:',
    'tonony tamin’ ny teny anglisy:', 'tonony:',
  ],
  mi: [
    'me tuhi i tēnei kōrero ki ia whakatāruatanga',
  ],
  mn: [
    'words and', 'ая:', 'бүх эрх хамгаалагдсан', 'дуучин:',
    'энэ мэдэгдлийг хэвлэсэн хувь бүр дээр оруулсан байх ёстой', 'үг ба aя:', 'үг ба ая:',
    'үг, ая:', 'үг, аяыг', 'үг:',
  ],
  ms: [
    'lirik dan', 'notis ini mesti disertakan pada setiap salinan yang dibuat',
  ],
  mt: [
    'mużika:', 'test u mużika:', 'test:',
  ],
  nl: [
    'alle rechten voorbehouden', 'deze kennisgeving moet op elke kopie vermeld worden',
    'musiek:', 'muziek:', 'tekst en muziek:', 'tekst naar:', 'tekst:',
    'voor incidenteel, niet-commercieel gebruik',
  ],
  no: [
    'denne notis må stå på alle kopier',
    'denne sangen kan kopieres til leilighetsvis, ikke-kommersiell bruk i kirken eller i hjemmet',
    'musikk:', 'overs.:', 'tekst og melodi:', 'tekst og musikk:', 'tekst:',
  ],
  pag: [
    'laineng:', 'texto tan laineng:', 'texto:',
  ],
  pl: [
    'informacja ta musi znajdować się na każdym egzemplarzu', 'muzyka:',
    'pieśń ta może być powielana na potrzeby kościoła lub na użytek domowy, bez prawa sprzedaży',
    'słowa i muzyka:', 'słowa:', 'wszelkie prawa zastrzeżone',
  ],
  pon: [
    'koul:', 'pwuhk oh koul:', 'pwuhk:',
  ],
  pt: [
    'arranger:', 'arranjo:', 'artista:', 'artists:', 'autor original:',
    'esta música pode ser copiada para uso', 'harmonização de',
    'informação deverá constar em todas as cópias', 'letra e música:', 'letra:', 'musica:',
    'música:', 'para voz e violão', 'performed by:', 'producer:', 'texto:',
    'todos os direitos reservados', 'versão de:', 'versão em português:', 'versão:',
    'words and music:', 'words:',
  ],
  ro: [
    'muzica:', 'textul şi muzica:', 'textul și muzica:', 'textul:', 'versuri și muzică:',
  ],
  rtm: [
    'fäeag ne him ta:', 'toag ne him ta:',
  ],
  ru: [
    'words and music:', 'words:', 'аранжировка:', 'аранжировщик:', 'все права защищены',
    'исполнитель:', 'музыка:', 'подобная ссылка должна содержаться в каждой сделанной копии',
    'продюсер:', 'слова и музыка:', 'слова:',
    'эту песню можно копировать для разового, некоммерческого использования в церкви или дома',
  ],
  sk: [
    'hudba:', 'slová a hudba:', 'text a hudba:',
  ],
  sl: [
    'besedilo in glasba:', 'besedilo in uglasbitev:', 'besedilo:', 'glasba:',
    'razmnoževanje pesmi je dovoljeno za priložnostno, nekomercialno uporabo v cerkvi ali doma',
    'to obvestilo mora biti na vsakem izvodu pesmi',
  ],
  sm: [
    'arranger:', 'fati:', 'i luga o kopi taitasi e faia', 'musika:', 'producer:',
    'ua taofia aia tatau uma', 'upu ma le fati:', 'upu:',
  ],
  sn: [
    'manzwi nemumhanzi:', 'manzwi:', 'mumhanzi:',
  ],
  sq: [
    'fjalët dhe muzika:', 'fjalët:',
    'kjo këngë mund të kopjohet për t’u përdorur me raste në kishë ose në shtëpi, jo për tregti',
    'ky shënim duhet të përfshihet në çdo kopje që bëhet', 'muzika:', 'teksti dhe muzika:',
    'teksti:',
  ],
  sr: [
    'аутор музике и текста:', 'музика:', 'текст и музика:', 'текст:',
  ],
  sv: [
    'denna text måste finnas med på varje kopia',
    'får kopieras för tillfällig, icke kommersiell användning i kyrkan eller hemmet', 'musik:',
    'text och musik:',
  ],
  sw: [
    'maandishi na muziki:', 'maandishi:', 'maneno na muziki:', 'muziki:',
    'notisi hii lazima ionekane kwenye kila nakala iliyotolewa',
    'wimbo huu ni kwa matumizi ya kawaida, ya kanisa yasiyo ya kibiashara au matumizi ya nyumbani',
  ],
  th: [
    'คำร้องและทำนอง โดย', 'ทำนอง:',
    'อนุญาตให้ทำสำเนาเพลงนี้ไว้ใช้ที่บ้านหรือที่โบสถ์ได้โดยไม่หวังผลในเชิงพาณิชย์ ขอให้ระบุหมายเหตุนี้ในสำเนาทุกฉบับ',
    'อนุญาตให้ทำสำเนาเพลงนี้ไว้ใช้ที่บ้านหรือที่โบสถ์ได้โดยไม่หวังผลในเชิงพาณิชย์ โปรดระบุหมายเหตุนี้ในสำเนาทุกฉบับ',
  ],
  tl: [
    'ang paunawang ito ay kailangang isama sa bawat kopyang gagawin',
    'di-pangkalakal na gamit sa simbahan o tahanan', 'himig:', 'lahat ng karapatan ay nakalaan',
    'mga titik at himig:', 'mga titik:', 'musika:', 'para sa boses at gitara', 'titik at himig:',
    'titik:',
  ],
  tn: [
    'mmino:', 'temana le mmino:', 'temana:',
  ],
  to: [
    'arranger:', 'e fakatokanga ko ʻení ʻi he tatau kotoa pē ʻoku hikí', 'fakalea mo',
    'fakalea:', 'fakaleá mo e fakatuʻungafasí:', 'fakaleá mo e tuʻungafasí:',
    'fakaleá mo fakatuʻungafasí:', 'fakaleá:', 'fakatuʻungafasi:', 'fakatuʻungafasí:',
    'performer:', 'producer:',
    'ʻe lava ke hiki ha tatau ʻo e hivá ni ke ngāue ʻaki fakatāutaha, faka-siasi pe ʻi ʻapi',
  ],
  tr: [
    'güfte ve müzik:', 'güfte:', 'müzik:',
  ],
  tw: [
    'nnwom:', 'ɛmu nsɛm ne nnwom:', 'ɛmu nsɛm:',
  ],
  ty: [
    'd’après le', 'e tu’uhia teie fa’aarara’a i ni’a i te hīmene tāta’itahi e nene’ihia',
    'fatura’a pāruruhia', 'musique de', 'pehe:', 'pehehia e', 'pāpa’ihia i',
  ],
  uk: [
    'має бути на кожній', 'музика:', 'слова і музика:', 'слова:', 'усі права застережено',
    'цю пісню можна копіювати для разового некомерційного церковного або домашнього використання',
  ],
  vi: [
    'bản dịch', 'lời:', 'nguyên văn và nhạc:', 'nguyên văn:', 'nhạc và lời:', 'nhạc:',
  ],
  war: [
    'mga pulong ngan musika:', 'mga pulong:', 'musika:',
  ],
  yue: [
    '曲：', '編曲：', '詞/曲：', '詞曲：', '詞與曲：', '詞：',
  ],
};


// The whole word ending at this syllable, gathered back over however many notes it's sung
// across. Syllables arrive one chord position at a time; only the one opening the word
// carries @wordpos i or s, so that's where the walk stops.
ChScore.prototype._wordEndingAt = function (syllables, index) {
  const parts = [];
  for (let k = index; k >= 0; k--) {
    const syls = syllables[k].syls ?? [];
    parts.unshift(syls.length ? syls.map(syl => syl.text).join('') : (syllables[k].text ?? ''));
    if (!['m', 't'].includes(syls[0]?.wordpos)) break;
  }
  return parts.join('');
}

// The middle value of a list of numbers, or null if there are none. Sorts a copy: the
// callers build their lists for this and shouldn't have to care that it reorders them.
ChScore.prototype._median = function (numbers) {
  if (!numbers.length) return null;
  const sorted = [...numbers].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

// Whether a word opens with a capital, reading past whatever is printed before the first
// letter. A word can be engraved with an opening quote or bracket on it ("\u201cFr\u00f6h-li-cher"),
// and testing the first character of the syllable then answers about the quote instead --
// which took the capital signal away from exactly the line-opening words that carry it.
ChScore.prototype._opensWithCapital = function (text) {
  const letters = (text ?? '').trim().replace(/^[^\p{L}\p{N}]+/u, '');
  return /^\p{Lu}/u.test(letters);
}

// Evidence that a phrase starts at each chord position, as a Map. Only word starts are
// scored — a phrase never begins mid-word — and every backward-looking signal reads the
// whole span since the previous syllable (its held notes and rests included), not just
// the chord position before, since the fermata or long note ending a phrase often sits
// several positions back. Scores are averaged over the lyric lines singing a position,
// so verses agreeing on a break reinforce it without a separate cross-verse pass.
ChScore.prototype._scorePhraseStarts = function (syllables, runs = null) {
  runs = runs ?? this._syllableStanzaRuns(syllables);
  const chordPositions = this._scoreData.chordPositions ?? [];

  const measures = this._scoreData.measures ?? [];
  const measureIndexOf = (cp) => chordPositions[cp]?.measureIndex;

  const systemBreakChordPositions = this._systemBreakChordPositions();

  // Cached on the score: all three read only _scoreData, and _scorePhraseStarts runs several
  // times per score -- twice per staff group, and once per signal again under diagnostics.
  this._scoreData.markChordPositions ??= (() => {
    const at = (selector) => {
      const found = new Set();
      for (const element of this._scoreData.meiParsed?.querySelectorAll(selector) ?? []) {
        found.add(Number.parseInt(element.getAttribute('ch-chord-position')));
      }
      return found;
    };
    const rests = new Set();
    for (const chordPosition of chordPositions) {
      if (chordPosition?.notesAndRests?.some(element => element.isRest && element.isMelody)) {
        rests.add(chordPosition.chordPosition);
      }
    }
    return {
      fermata: at('fermata[ch-chord-position]'),
      breath: at('breath[ch-chord-position], caesura[ch-chord-position]'),
      rest: rests,
    };
  })();
  const fermataChordPositions = this._scoreData.markChordPositions.fermata;

  // A breath mark or caesura is the engraver saying outright where a phrase ends, which
  // nothing else here does -- every other signal infers it. Both are annotated with the chord
  // position the next phrase starts at (see _annotateDirections), so unlike the backward-looking
  // signals they are read at the candidate itself.
  const breathChordPositions = this._scoreData.markChordPositions.breath;

  // Where the melody rests. A rest is a phrase break the engraver wrote down whatever its
  // length: an eighth note followed by an eighth rest says "stop here" more plainly than the
  // quarter note's worth of time they add up to, which is all the duration test below can see.
  const restChordPositions = this._scoreData.markChordPositions.rest;

  const durations = [];
  for (const cp of this._scoreData.audibleChordPositions ?? []) {
    if (chordPositions[cp]?.durationQ > 0) durations.push(chordPositions[cp].durationQ);
  }
  const medianDuration = this._median(durations) ?? 1;

  // Raw per-signal hits, kept unweighted so the text signals can be calibrated once the
  // whole score has been seen
  const hits = new Map(); // cp -> { count, punctuation, capital, ... }
  // The same, kept per lyric line. The shared scores average the verses stacked on a staff
  // against each other, which is what lets them reinforce a break; these say what each
  // verse on its own saw, which is what lets one shift off the shared answer (see
  // _alignPhraseStartsToRun).
  const hitsByLine = new Map(); // lyricLineId -> cp -> { ... }
  let currentLine = null;
  const bump = (cp, signal, value = 1) => {
    if (!hits.has(cp)) hits.set(cp, { count: 0 });
    hits.get(cp)[signal] = (hits.get(cp)[signal] ?? 0) + value;
    if (currentLine == null) return;
    if (!hitsByLine.has(currentLine)) hitsByLine.set(currentLine, new Map());
    const byCp = hitsByLine.get(currentLine);
    if (!byCp.has(cp)) byCp.set(cp, {});
    byCp.get(cp)[signal] = (byCp.get(cp)[signal] ?? 0) + value;
  };

  const functionWords = this._phraseFunctionWords[this._scoreData.scoreMetadata?.lang];
  // Memoized: the words a line can end on are the commonest words there are, so the
  // same handful ("the", "and", "my") is looked up over and over.
  const foldedWords = new Map();
  const foldWordCached = (word) => {
    if (!foldedWords.has(word)) foldedWords.set(word, this._foldWord(word));
    return foldedWords.get(word);
  };

  let wordStarts = 0;
  for (const run of runs) {
    currentLine = run.lyricLineId ?? null;
    for (let i = 1; i < run.syllables.length; i++) {
      const syllable = run.syllables[i];
      const previous = run.syllables[i - 1];
      const firstSyl = syllable.syls?.[0];
      if (!this._syllableStartsWord(syllable)) continue; // Never break mid-word

      const cp = syllable.chordPositions[0];
      wordStarts += 1;
      bump(cp, 'count');

      const previousText = (previous.syls?.at(-1)?.text ?? previous.text ?? '').trim();
      if (this._patterns.phrasePunctuation.test(previousText)) {
        // An initial's period ends a name, not a line ("Joseph F. Smith", and seven more
        // like it in "Latter-day Prophets"). Read as the whole word, gathered back over
        // the notes it is sung across, so a word whose last syllable happens to be one
        // letter is not mistaken for one.
        const previousWord = this._wordEndingAt(run.syllables, i - 1).trim();
        if (!this._patterns.initialAbbreviation.test(previousWord)) bump(cp, 'punctuation');
      }
      // A line ending on a word that leans on the next one is evidence against a break.
      // Compared as a whole word, gathered back across the notes it's sung over: a word
      // split between them arrives a fragment at a time, and matching on the fragment it
      // ends with never recognizes a multi-syllable entry ("ev-’ry" reaching here as "ry").
      if (functionWords && ['s', 't', null, undefined].includes(previous.syls?.at(-1)?.wordpos)) {
        const bare = foldWordCached(this._wordEndingAt(run.syllables, i - 1));
        if (functionWords.has(bare)) bump(cp, 'functionWord');
      }
      if (this._opensWithCapital(firstSyl?.text ?? syllable.text)) bump(cp, 'capital');

      // The span the previous syllable occupies: its own onset plus every position with
      // no syllable of its own, which _gatherSyllables already appended to it
      const span = previous.chordPositions;
      // How long since the previous syllable was sung, however that time is filled. A held
      // note and a rest are the same thing to a singer waiting to start the next phrase, and
      // measuring them separately made one graded and the other merely present-or-absent.
      const gapDuration = span.reduce((total, spanCp) => total + (chordPositions[spanCp]?.durationQ ?? 0), 0);
      // One signal, not three: a long wait, a rest of any length, and a breath mark or
      // caesura are the same evidence arriving by different routes, and a position with
      // two of them is not twice the evidence -- an eighth rest is already a wait, and a
      // breath mark is usually written over one.
      if (gapDuration >= medianDuration * 1.75
        || span.some(spanCp => restChordPositions.has(spanCp))
        || breathChordPositions.has(cp)) bump(cp, 'gap');
      if (span.some(spanCp => fermataChordPositions.has(spanCp))) bump(cp, 'fermata');
      if (systemBreakChordPositions.has(cp)) bump(cp, 'systemBreak');

      // Barlines crossed between the previous syllable and this one.
      // Repeat barlines are deliberately not evidence: in a song that doesn't start on a
      // downbeat they routinely fall mid-phrase or mid-word ("This Is the Christ",
      // "Were You There?").
      const fromIndex = measureIndexOf(span[0]);
      const toIndex = measureIndexOf(cp);
      if (fromIndex != null && toIndex != null && toIndex > fromIndex) {
        const crossed = measures.slice(fromIndex, toIndex);
        if (crossed.some(measure => ['dbl', 'end'].includes(measure.rightBarLine))) bump(cp, 'barLine');
      }
    }
  }

  // What this score's own text supports, which is the last thing deciding a weight
  const totalHits = (signal) => [...hits.values()].reduce((total, entry) => total + (entry[signal] ?? 0), 0);
  const rateOf = (signal) => (wordStarts ? totalHits(signal) / wordStarts : 0);
  const weights = this._weights({ capital: rateOf('capital'), punctuation: rateOf('punctuation') });
  const breakCost = weights.breakCost;

  const scores = new Map();
  for (const [cp, entry] of hits) {
    let score = 0;
    for (const [signal, weight] of Object.entries(weights)) {
      if (!entry[signal]) continue;
      score += weight * (entry[signal] / entry.count);
    }
    scores.set(cp, score);
  }

  // Added into a map of their own first: a bonus belongs to the chord position rather than
  // to any one verse, so each line's own score needs the same figure added to it.
  const bonuses = new Map([...hits.keys()].map(cp => [cp, 0]));
  this._addBeatPhaseBonus(bonuses, runs);
  this._addPrintedLineBonus(bonuses, runs);
  for (const [cp, bonus] of bonuses) scores.set(cp, (scores.get(cp) ?? 0) + bonus);

  const scoresByLine = new Map();
  for (const [lyricLineId, byCp] of hitsByLine) {
    const lineScores = new Map();
    for (const [cp, entry] of byCp) {
      let score = bonuses.get(cp) ?? 0;
      for (const [signal, weight] of Object.entries(weights)) {
        if (!entry[signal]) continue;
        score += weight;
      }
      lineScores.set(cp, score);
    }
    scoresByLine.set(lyricLineId, lineScores);
  }
  // `breakCost` is returned alongside the scores because only this pass knows how much of
  // the weight table this score's own text actually supports
  return { scores: scores, breakCost: breakCost, scoresByLine: scoresByLine };
}

// Phrases start at the same point in the measure throughout a stanza — not necessarily the
// downbeat, and not necessarily the same point in every stanza. "Behold the Wounds in Jesus\u2019 Hands" starts every line on beat 4 of 4, so
// rewarding downbeats pointed at the wrong syllable every time; the beat has to be read off
// the score. One signal among the others, not a rule: it lifts the candidates on that beat
// and never rules out the ones off it. Reading only where notes fall, it works the same in a
// language whose spelling marks no phrase at all.
ChScore.prototype._addBeatPhaseBonus = function (scores, runs) {
  const chordPositions = this._scoreData.chordPositions ?? [];
  const beatOf = (cp) => {
    const measure = this._scoreData.measures?.[chordPositions[cp]?.measureIndex];
    if (!measure || measure.startQ == null) return null;
    const [count, unit] = measure.timeSignature ?? [0, 0];
    const fullMeasureQ = count && unit ? count * (4 / unit) : 0;
    if (!fullMeasureQ) return null;
    // A pickup's notes sit at the end of the measure rather than the start: an eighth-note
    // pickup into 4/4 is on beat 4½, not beat 1. Every other measure is counted from its
    // own start.
    const lead = measure.measureType === 'partial-pickup'
      ? fullMeasureQ - (measure.durationQ ?? fullMeasureQ) : 0;
    return (lead + chordPositions[cp].startQ - measure.startQ) % fullMeasureQ;
  };

  // Which beat it is comes from the music, not from the evidence: the beat the first sung
  // syllable falls on says where phrases sit against the barline, all song long. That is the
  // pickup where a song has one, and it is still right where voices enter mid-measure after an
  // instrumental opening ("A Child's Prayer"), which no pickup measure describes.
  let songPhraseBeat = null;
  let earliest = Infinity;
  for (const run of runs) {
    const opening = run.syllables[0]?.chordPositions?.[0];
    if (opening == null || opening >= earliest) continue;
    earliest = opening;
    songPhraseBeat = beatOf(opening);
  }
  if (songPhraseBeat == null) return;

  // A chorus need not come in on the same beat as the verses ("It Is Well with My Soul"), so
  // a section type may keep its own -- but only on the whole type's say-so, since one stanza
  // can open off the beat its phrases keep. Every stanza of the type long enough to hold a
  // phrase must agree, and there must be more than one; otherwise the song's pickup stands.
  const CH_MIN_PHRASE_SYLLABLES = 4;
  const openingsByType = new Map();
  for (const run of runs) {
    if (run.syllables.length < CH_MIN_PHRASE_SYLLABLES) continue;
    const opening = run.syllables[0]?.chordPositions?.[0];
    const beat = opening == null ? null : beatOf(opening);
    if (beat == null) continue;
    const type = run.type ?? '';
    if (!openingsByType.has(type)) openingsByType.set(type, []);
    openingsByType.get(type).push(beat);
  }
  const beatByType = new Map();
  for (const [type, beats] of openingsByType) {
    if (beats.length > 1 && beats.every(beat => Math.abs(beat - beats[0]) < 0.01)) {
      beatByType.set(type, beats[0]);
    }
  }

  const bonus = this._weights().beatPhase;
  const bonused = new Set();
  for (const run of runs) {
    const phraseBeat = beatByType.get(run.type ?? '') ?? songPhraseBeat;
    for (const syllable of run.syllables) {
      const cp = syllable.chordPositions[0];
      // Stacked verses sing the same chord positions, so the bonus is paid once for each
      if (!scores.has(cp) || bonused.has(cp)) continue;
      const beat = beatOf(cp);
      if (beat != null && Math.abs(beat - phraseBeat) < 0.01) {
        scores.set(cp, scores.get(cp) + bonus);
        bonused.add(cp);
      }
    }
  }
}

// Verses printed below the music carry real line breaks from <lb>. Each printed line is
// matched on its own — not as part of a whole stanza — so a mid-verse refrain printed on
// one line is recovered, a typo costs only its own line, and lines can match out of order
// or repeat. Matching on the head and tail of a line rather than the whole of it is what
// makes a typo in the middle harmless. Strong evidence, not an override: printed verses
// are sometimes wrapped to fit a column rather than by phrase.
// A run's syllables as one folded string, with each character remembering which syllable
// it came from -- what both readers of the printed verses match against.
ChScore.prototype._foldedRunStream = function (run) {
  let stream = '';
  const syllableIndexByChar = [];
  run.syllables.forEach((syllable, index) => {
    for (const char of this._foldedSyllable(syllable.text)) {
      stream += char;
      syllableIndexByChar.push(index);
    }
  });
  return { stream: stream, syllableIndexByChar: syllableIndexByChar };
}

// A syllable's text folded for matching. Memoized per text rather than per run: syllables repeat
// heavily across verses, and a run's stream would outlive its syllables, since later passes
// rebuild runs by spreading them.
ChScore.prototype._foldedSyllable = function (text) {
  const key = text ?? '';
  this._foldedSyllableText ??= new Map();
  if (!this._foldedSyllableText.has(key)) {
    this._foldedSyllableText.set(key, this._foldForMatching(key, 'remove'));
  }
  return this._foldedSyllableText.get(key);
}

// The stanzas printed below the music, each line as its folded words and their joined text.
// The one place they are read: both the division taken as fact and the bonus anchors start here.
ChScore.prototype._printedStanzaLines = function () {
  if (!this._printedLines) {
    // Wrapped blocks are left out: this is read for where a stanza divides, and a block
    // wrapped to the page divides where the column ended
    this._printedLines = this._stanzaTextBlocks().filter(block => !block.wrapped).map(block => {
      const lines = [];
      for (const raw of block.html.split('\n')) {
        const words = raw.split(/\s+/)
          .map(word => this._foldForMatching(word, 'remove')).filter(Boolean);
        if (words.length) lines.push({ words: words, text: words.join('') });
      }
      return { lines: lines, text: lines.map(line => line.text).join('') };
    });
  }
  return this._printedLines;
}

// What each printed line is recognized by: whole words from either end, until the anchor is
// long enough and spans a word boundary -- one long word matched anywhere is not evidence.
ChScore.prototype._printedLineAnchors = function () {
  if (!this._printedAnchors) {
    const ANCHOR_LENGTH = 10;
    // The words rather than the string, so the tail can be gathered backwards and put back
    // in reading order
    const anchorWords = (words) => {
      let length = 0;
      for (let count = 0; count < words.length; count++) {
        length += words[count].length;
        if (length >= ANCHOR_LENGTH && count >= 1) return words.slice(0, count + 1);
      }
      return null;
    };

    this._printedAnchors = [];
    for (const stanza of this._printedStanzaLines()) {
      for (const line of stanza.lines) {
        if (line.text.length < 6) continue;
        // Both ends answer to the same word count and total, so either both anchor or neither
        const head = anchorWords(line.words);
        if (!head) continue;
        const tail = anchorWords([...line.words].reverse());
        this._printedAnchors.push({
          head: head.join(''),
          tail: [...tail].reverse().join(''),
        });
      }
    }
  }
  return this._printedAnchors;
}

// Where a printed stanza divides its lines, for a run whose words it matches exactly. Taken
// as the answer rather than weighed as evidence: the text printed below the music is the
// poet's own line division, and beats anything inferred from case, punctuation and note
// length. Exact agreement on the words is the guard -- printed verses that are a partial set,
// or wrapped to fit a column, differ in their letters and leave the run to be scored.
ChScore.prototype._printedBreaksForRun = function (run) {
  if (this._ignorePrintedVerses) return null;
  const stanzas = this._printedStanzaLines();
  if (!stanzas.length) return null;
  const { stream, syllableIndexByChar } = this._foldedRunStream(run);
  if (!stream) return null;

  const stanza = stanzas.find(candidate => candidate.text === stream);
  if (!stanza || stanza.lines.length < 2) return null;

  const breaks = [];
  let at = 0;
  for (const line of stanza.lines.slice(0, -1)) {
    at += line.text.length;
    const index = syllableIndexByChar[at];
    // A printed line that ends mid-word is the engraver wrapping a column, not dividing a
    // phrase, and nothing else here may break a word across two lines
    const opensWord = this._syllableStartsWord(run.syllables[index]);
    if (index == null || index === 0 || !opensWord) return null;
    breaks.push(index);
  }
  return breaks;
}

// Where injected syllables said a line ends (SPACE_NEWLINE), as break indices into this run, or
// null where none did. `complete` says every syllable in the run was injected, so those breaks
// are all of its lines; otherwise they're added to the ones the engraved words get.
ChScore.prototype._injectedBreaksForRun = function (run) {
  const breaks = [];
  let complete = true;
  let previousEndsLine = false;
  for (const [index, syllable] of run.syllables.entries()) {
    const syls = syllable.syls ?? [];
    if (!syls.some(syl => syl.injected)) complete = false;
    if (previousEndsLine && index > 0 && this._syllableStartsWord(syllable)) breaks.push(index);
    previousEndsLine = syls.some(syl => syl.lineEnd);
  }
  return breaks.length ? { breaks: breaks, complete: complete } : null;
}

// Where the lines break, written down so a caller can store it and hand it back -- the same
// bargain partsTemplate and sectionsTemplate make. A semicolon-separated list of positions,
// each one either a chord position or `<measureNumber>@<beat>`:
//
//   "12; 34; 56"          chord positions -- exact, and cheapest read back against the
//                         score they came from
//   "4@1; 8@1; 12@3.5"    measure and beat -- portable, and what survives a different
//                         engraving of the same song, which is the point of storing one
//   "4@1; 8@1[1.2]"       a break only some of the verses sung there take
//   "4@1; 6@3?; 8@1"      an optional break (`?`): the line may divide there but needn't,
//                         written into the lyrics as <wbr> before the word
//
// The beat is MEI's @tstamp, counting from 1 within the time signature, and runs on through a
// measure written in more than one <measure>, so how the measure was written is invisible to a
// template (see _measuresFrom). All three templates read a position through
// _parseTemplatePosition, and measure and beat is the default form.
//
// The list is flat and song-wide, since verses stacked on the same music mostly break in the
// same places. An entry names the lyric lines it belongs to only where they disagree, the way
// a sectionsTemplate range names its staves.
ChScore.prototype._convertLyricLinesToTemplate = function (lyricLineBreaks, form = 'measure-beat') {
  return this._writeLyricLinesTemplate(this._lyricLineBreakEntries(lyricLineBreaks), form);
}

// Add a value to a Set kept under `key`, creating the Set on first use.
ChScore.prototype._addToSetMap = function (map, key, value) {
  if (!map.has(key)) map.set(key, new Set());
  map.get(key).add(value);
}

// The collected breaks as one entry per chord position, each naming the lyric lines that
// break there -- or null for "every line sung here does", which is what leaves the entry
// unqualified and portable.
ChScore.prototype._lyricLineBreakEntries = function (lyricLineBreaks) {
  if (!lyricLineBreaks) return null;
  const { breakers, singers, optional } = lyricLineBreaks;
  const positions = [...new Set([...breakers.keys(), ...optional.keys()])].sort((a, b) => a - b);
  // A position can be a break for some lines and an optional one for others: two entries
  return positions.flatMap(chordPosition => {
    const broke = breakers.get(chordPosition) ?? new Set();
    const mayBreak = new Set([...(optional.get(chordPosition) ?? [])].filter(id => !broke.has(id)));
    const sang = singers.get(chordPosition) ?? new Set([...broke, ...mayBreak]);
    return [[broke, false], [mayBreak, true]].filter(([ids]) => ids.size).map(([ids, isOptional]) => ({
      chordPosition: chordPosition,
      // Unqualified where every line sung here takes it (as a break, or as one or the other)
      lyricLineIds: [...sang].every(id => ids.has(id) || (isOptional && broke.has(id))) ? null : [...ids].sort(),
      optional: isOptional,
    }));
  });
}

// Render entries in either form. A position with no measure behind it falls back to its
// chord position, which is still readable against this score.
ChScore.prototype._writeLyricLinesTemplate = function (entries, form = 'measure-beat') {
  if (!entries || entries.length === 0) return null;
  return entries.map(entry => {
    const text = this._writeTemplatePosition(entry.chordPosition, form) + (entry.optional ? '?' : '');
    return entry.lyricLineIds ? `${text}[${entry.lyricLineIds.join(',')}]` : text;
  }).join('; ');
}

// Rewrite a template in the other form, against this score. The two are interchangeable --
// a caller reading a stored template back against the score it came from wants the chord
// positions, and one storing it wants the measures and beats.
ChScore.prototype._convertLyricLinesTemplateForm = function (lyricLinesTemplate, form) {
  return this._writeLyricLinesTemplate(this._parseLyricLinesTemplate(lyricLinesTemplate), form);
}

// A template's entries resolved against this score, or null if there is no template. Parsed
// per entry rather than per template, so a list mixing the two forms costs nothing to
// tolerate -- nothing here emits one. Cached, since every run asks the same question.
ChScore.prototype._parseLyricLinesTemplate = function (lyricLinesTemplate) {
  if (!lyricLinesTemplate) return null;
  const cache = this._lyricLinesTemplateCache;
  if (cache?.scoreData === this._scoreData && cache.template === lyricLinesTemplate) {
    return cache.entries;
  }

  // A position naming a place this score hasn't got says the template was written against
  // another engraving, so the whole of it is ignored (null), as if none had been given
  let entries = [];
  for (const entry of lyricLinesTemplate.split(';')) {
    const match = entry.trim().match(/^([^[\]?]+?)\s*(\?)?(?:\[([^\]]*)\])?$/);
    if (!match) continue;
    const [, position, optional, lyricLineIdsStr] = match;
    const lyricLineIds = lyricLineIdsStr ? lyricLineIdsStr.split(',').map(id => id.trim()) : null;
    const chordPosition = this._resolveTemplatePosition(position, this._scoreData.numChordPositions);
    if (chordPosition === null) {
      console.warn(`Ignoring lyric lines template: "${position.trim()}" names a position this score hasn't got.`);
      entries = null;
      break;
    }
    entries.push({ chordPosition: chordPosition, lyricLineIds: lyricLineIds, optional: Boolean(optional) });
  }
  entries?.sort((a, b) => a.chordPosition - b.chordPosition);

  this._lyricLinesTemplateCache = {
    scoreData: this._scoreData, template: lyricLinesTemplate, entries: entries,
  };
  return entries;
}

// A lyricLinesTemplate given as a function is asked once, with the stanzas as they settled, and
// its answer is then the template. It gets each stanza in sung order: its lyric line, its type
// where known, and its words, each with the chord position it starts on. A function that
// fails or answers nothing leaves the lines to be worked out as usual.
ChScore.prototype._resolveLyricLinesTemplateFunction = function (runs) {
  const template = this._suppliedTemplates.lyricLines;
  if (typeof template !== 'function') return;
  const stanzas = runs.map(run => {
    const words = [];
    for (const [index, syllable] of run.syllables.entries()) {
      // A note carrying two words ("cia y" in an elision) keeps them apart, as one entry:
      // a line can only start where a note does
      const syls = syllable.syls ?? [];
      const text = syls.length
        ? syls.map((syl, at) => (at > 0 && !['m', 't'].includes(syl.wordpos) ? ' ' : '') + syl.text).join('')
        : (syllable.text ?? '');
      if (index === 0 || this._syllableStartsWord(syllable)) {
        words.push({ text: text, chordPosition: syllable.chordPositions[0] });
      } else {
        words[words.length - 1].text += text;
      }
    }
    return {
      lyricLineId: run.lyricLineId ?? null,
      type: run.type ?? (run.isChorus ? 'chorus' : null),
      words: words,
    };
  });
  let answer = null;
  try {
    answer = template(stanzas);
  } catch (error) {
    console.warn(`Ignoring lyric lines template function: ${error?.message ?? error}`);
  }
  this._suppliedTemplates.lyricLines = typeof answer === 'string' && answer.trim() ? answer : null;
}

// A supplied template resolved to this run's own syllables: { breaks, optional }, the break
// indices (null for none) and the chord positions of its optional breaks, or null to leave
// the run to whatever would have decided it. Guarded like _printedBreaksForRun: a
// break must land on a syllable that opens a word, and a stanza whose positions can't all be
// placed falls back rather than half-applying. The list is song-wide, so only positions
// inside this run's span and addressed to a lyric line it sings are its business.
ChScore.prototype._lyricLineBreaksForRun = function (run, sungChordPositions = null) {
  const entries = this._parseLyricLinesTemplate(this._suppliedTemplates.lyricLines);
  if (!entries || entries.length === 0) return null;

  // Every lyric line this run sings, not just the one it is named for: a section can take two
  // of them, one after the other, and a break addressed to either is this run's business.
  const lyricLineIds = new Set([run.lyricLineId ?? '']);
  for (const syllable of run.syllables) {
    for (const id of syllable.lyricLineIds ?? []) lyricLineIds.add(id);
  }
  const addressed = entries
    .filter(entry => !entry.lyricLineIds || entry.lyricLineIds.some(id => lyricLineIds.has(id)));
  const wanted = new Set(addressed.filter(entry => !entry.optional).map(entry => entry.chordPosition));
  const optional = new Set(addressed.filter(entry => entry.optional).map(entry => entry.chordPosition));
  if (wanted.size === 0 && optional.size === 0) return null;

  // Walked by syllable rather than looked up by chord position, because a run sings through
  // a repeat: a chorus written once and played twice comes past the same positions again,
  // and a break belongs to every pass, not just the first.
  const breaks = [];
  const reached = new Set();
  let lowest = Infinity;
  let highest = -Infinity;
  for (const [index, syllable] of run.syllables.entries()) {
    const chordPosition = syllable.chordPositions[0];
    lowest = Math.min(lowest, chordPosition);
    highest = Math.max(highest, chordPosition);
    if (index === 0 || !wanted.has(chordPosition)) continue;
    // Nothing may break a word across two lines, and a template that asks for it is
    // addressed to some other engraving of the song
    if (!this._syllableStartsWord(syllable)) return null;
    reached.add(chordPosition);
    breaks.push(index);
  }

  // A position outside the run's span belongs to another stanza; one inside it that this run
  // doesn't sing belongs to whatever does, since a span is not solid -- a chorus given its own
  // section brackets positions the verses sing and it does not. What says the template was
  // written against another engraving is a position *nothing* sings, so that is what is asked,
  // and the stanza falls back rather than half-applying its breaks.
  for (const chordPosition of wanted) {
    if (chordPosition <= lowest || chordPosition > highest) continue;
    if (reached.has(chordPosition)) continue;
    if (sungChordPositions?.has(chordPosition)) continue;
    return null;
  }
  return { breaks: breaks.length > 0 ? breaks : null, optional: optional };
}

ChScore.prototype._addPrintedLineBonus = function (scores, runs) {
  if (this._ignorePrintedVerses) return;
  const anchors = this._printedLineAnchors();
  if (!anchors.length) return;

  const bonus = this._weights().printedLine;
  const bonused = new Set();
  for (const run of runs) {
    const { stream, syllableIndexByChar } = this._foldedRunStream(run);
    if (!stream) continue;

    const bonusAt = (syllableIndex) => {
      const syllable = run.syllables[syllableIndex];
      if (!syllable) return;
      const cp = syllable.chordPositions[0];
      // Paid once per position, whatever finds it. Every printed line is matched against
      // every stanza, and a repeated line matches in several of them at the same place, so
      // adding on each hit let one signal reach many times its own weight -- the six
      // signals scored above are averaged over the lines singing a position and cannot.
      if (!scores.has(cp) || bonused.has(cp)) return;
      bonused.add(cp);
      scores.set(cp, scores.get(cp) + bonus);
    };

    for (const { head, tail } of anchors) {
      for (let at = stream.indexOf(head); at !== -1; at = stream.indexOf(head, at + 1)) {
        bonusAt(syllableIndexByChar[at]);
      }
      for (let at = stream.indexOf(tail); at !== -1; at = stream.indexOf(tail, at + 1)) {
        bonusAt(syllableIndexByChar[at + tail.length]);
      }
    }
  }
}

// Rather than thresholding the evidence, each stanza is segmented with dynamic programming
// against a prior on how long a line runs, so "phrases have at least a few syllables" and
// "a stanza's lines are about the same length" are costs rather than special cases. Two
// passes: the first finds the group's own typical line length, the second segments against it.
//
// Which staff a stanza is sung from. Lyric line ids are 'staff.line'.
ChScore.prototype._staffOfRun = function (run) {
  return String(run?.lyricLineId ?? '').split('.')[0];
}

// The phrase starts that apply to one stanza. On a two-part song each staff keeps its own;
// everywhere else every stanza shares the one set.
ChScore.prototype._phraseStartsFor = function (phraseStarts, run) {
  return phraseStarts.byLine.get(run.lyricLineId ?? '') ?? new Set();
}

// Where lyric phrases start, as a Map of staff to the chord positions that open one there.
//
// Segmented per staff on a two-part song, and over the whole score otherwise. Two parts
// sing different words across the same chord positions, so scoring them together averages
// one part's evidence against the other's, and one target length is struck between two
// line lengths that were never meant to agree -- which is what breaks "I Pray in Faith"
// after "He hears" rather than after "Father.". Stacked verses of one part still share,
// which is what lets verses agreeing on a break reinforce it.
ChScore.prototype._getPhraseStartsByStaff = function (syllables, runs = null,
  { applyTemplate = false } = {}) {
  runs = runs ?? this._syllableStanzaRuns(syllables);
  const byLine = new Map();
  const askedByLine = new Map();
  const templatedByLine = new Map();
  const injectedWholeLines = new Set();
  const optionalByLine = new Map();
  const scoresByLine = new Map();
  const openInAllLines = new Map();
  let breakCost = this._weights().breakCost;
  const groups = this._scoreData.features?.hasTwoPartMelody
    ? [...new Set(runs.map(run => this._staffOfRun(run)))]
      .map(staff => runs.filter(run => this._staffOfRun(run) === staff))
    : [runs];
  for (const group of groups) {
    const segmented = this._segmentRuns(syllables, group, applyTemplate);
    breakCost = segmented.breakCost;
    for (const lyricLineId of segmented.askedByLine.keys()) byLine.set(lyricLineId, segmented.starts);
    for (const [lyricLineId, asked] of segmented.askedByLine) askedByLine.set(lyricLineId, asked);
    for (const [lyricLineId, templated] of segmented.templatedByLine) {
      templatedByLine.set(lyricLineId, templated);
    }
    for (const lyricLineId of segmented.injectedWholeLines) injectedWholeLines.add(lyricLineId);
    for (const [lyricLineId, optional] of segmented.optionalByLine) optionalByLine.set(lyricLineId, optional);
    for (const [lyricLineId, lineScores] of segmented.scoresByLine) {
      scoresByLine.set(lyricLineId, lineScores);
    }
    for (const [chordPosition, open] of segmented.openInAllLines) {
      openInAllLines.set(chordPosition, open);
    }
  }
  return { byLine: byLine, askedByLine: askedByLine, openInAllLines: openInAllLines,
    templatedByLine: templatedByLine, injectedWholeLines: injectedWholeLines,
    optionalByLine: optionalByLine, scoresByLine: scoresByLine, breakCost: breakCost };
}

// The staff's phrase starts, moved onto syllables this stanza can actually break at.
//
// Verses stacked on one staff share their breaks -- they are sung to the same notes -- but
// they do not divide their words at the same notes: "light-ing" in one verse spans the
// note "be-fore" starts on in another. A break landing inside this verse's word is dropped
// outright at emission, where breakLine leaves a half-built word alone, and the verse comes
// out a line short. So it is moved to the nearest syllable that opens a word, a syllable
// either way -- earlier for preference, which keeps the whole word on the new line.
ChScore.prototype._alignPhraseStartsToRun = function (phraseStarts, run) {
  const starts = this._phraseStartsFor(phraseStarts, run);
  const lineScores = phraseStarts.scoresByLine?.get(run.lyricLineId) ?? new Map();
  const weights = this._weights();
  const breakCost = phraseStarts.breakCost ?? weights.breakCost;
  const opensWord = (syllable) => this._syllableStartsWord(syllable);
  const ownScore = (index) => lineScores.get(run.syllables[index]?.chordPositions[0]) ?? 0;

  const asked = phraseStarts.askedByLine?.get(run.lyricLineId ?? '') ?? null;
  const vetoBelow = weights.foreignBreakFloor;
  // A break the caller's template asked for, tracked through the move below so the rules
  // that weigh candidates against each other can tell instruction from evidence
  const templated = phraseStarts.templatedByLine?.get(run.lyricLineId ?? '') ?? null;
  // A stanza injected whole, with its own line ends, takes those and none offered by others
  const injectedWhole = phraseStarts.injectedWholeLines?.has(run.lyricLineId ?? '') ?? false;
  const optionalBreaks = phraseStarts.optionalByLine?.get(run.lyricLineId ?? '') ?? null;

  const chosen = [];
  for (const [index, syllable] of run.syllables.entries()) {
    if (index === 0 || !starts.has(syllable.chordPositions[0])) continue;

    // A break another verse asked for, which this verse's own words say nothing about, is
    // declined: stacked verses divide where their own sentences end, and "I Have Two Ears"
    // ends its first verse's line two syllables after its second's, which left "me" alone
    // on a line. Only where this verse is silent -- any real signal of its own and it keeps
    // the break, which is what verses reinforcing each other means.
    // A template marking an optional break here for this verse says it needn't break, so
    // that wins over another verse's break as well.
    if (asked && !asked.has(syllable.chordPositions[0])
      && (injectedWhole || optionalBreaks?.has(syllable.chordPositions[0])
        || (lineScores.get(syllable.chordPositions[0]) ?? 0) < vetoBelow)) continue;

    if (!opensWord(syllable)) {
      // The break cannot stand inside a word -- emission would drop it, leaving this verse a
      // line short -- so it moves to the nearest syllable that opens one, earlier for
      // preference. Usually that is a syllable away, which is all the room two verses sung
      // from one staff ever need; a word set to these notes can be longer than two syllables,
      // so the search widens until it finds one, bounded by how long a line wants to be.
      let moved = null;
      for (let away = 1; away <= CH_COMFORTABLE_LINE_SYLLABLES && moved == null; away++) {
        moved = [index - away, index + away]
          .find(at => at > 0 && at < run.syllables.length && opensWord(run.syllables[at])) ?? null;
      }
      if (moved != null) {
        chosen.push({ index: moved, chordPosition: run.syllables[moved].chordPositions[0],
          templated: Boolean(templated?.has(syllable.chordPositions[0])) });
      }
      continue;
    }

    // Where this verse could take the break instead, a syllable either way
    const neighbours = [index - 1, index + 1].filter(at =>
      at > 0 && at < run.syllables.length && opensWord(run.syllables[at]));

    // Both are legal, so the shared answer stands unless this verse's own words say
    // otherwise: a neighbour has to be worth breaking on by itself and to beat what is
    // under the break here. Verses stacked on a staff can then divide a syllable apart --
    // one taking the strong signal at cp 5 and another the one at cp 6 -- rather than both
    // being held to the average between them.
    let best = index;
    for (const at of neighbours) {
      if (ownScore(at) > breakCost
        && ownScore(at) > ownScore(best) + weights.verseShiftMargin) best = at;
    }
    chosen.push({ index: best, chordPosition: run.syllables[best].chordPositions[0],
      templated: Boolean(templated?.has(syllable.chordPositions[0])) });
  }

  // One break to a neighbourhood, where a neighbourhood is as long as a line wants to be:
  // two shared positions a syllable apart are two verses disagreeing about one break, not a
  // line of one syllable. Which of them stands: a position every stanza sung there could
  // break at first, then one this verse asked for, then the one its own words score higher.
  const openInAll = (candidate) =>
    phraseStarts.openInAllLines?.get(candidate.chordPosition) ?? true;
  const prefers = (candidate, against) => {
    if (openInAll(candidate) !== openInAll(against)) return openInAll(candidate);
    const candidateAsked = !asked || asked.has(candidate.chordPosition);
    const againstAsked = !asked || asked.has(against.chordPosition);
    if (candidateAsked !== againstAsked) return candidateAsked;
    return ownScore(candidate.index) > ownScore(against.index);
  };

  const aligned = new Set();
  const kept = [];
  for (const candidate of chosen) {
    const previous = kept.at(-1);
    if (previous && candidate.index - previous.index < CH_COMFORTABLE_LINE_SYLLABLES) {
      // None of this weighs on a break the caller's template asked for: two of those close
      // together is a short line the caller wants ("Sh, be still."), not two readings of one
      // break. Only where neither is the caller's is the shorter reading taken.
      if (candidate.templated && previous.templated) {
        kept.push(candidate);
        continue;
      }
      if (candidate.templated !== previous.templated) {
        if (candidate.templated) kept[kept.length - 1] = candidate;
        continue;
      }
      if (prefers(candidate, previous)) kept[kept.length - 1] = candidate;
      continue;
    }
    kept.push(candidate);
  }
  for (const { chordPosition } of kept) aligned.add(chordPosition);
  return aligned;
}

// Every phrase start in the score, whichever staff answered for it.
ChScore.prototype._getPhraseStartChordPositions = function (syllables, runs = null) {
  const all = new Set();
  for (const starts of this._getPhraseStartsByStaff(syllables, runs).byLine.values()) {
    for (const chordPosition of starts) all.add(chordPosition);
  }
  return all;
}

// How long a line wants to be. Not a floor: a line shorter than this pays shortLineCost for
// every syllable it lacks, wherever in the stanza it falls, so a closing tag ("Evermore!") is
// affordable where the evidence is there and a stray two-syllable line still isn't. It is also
// how close two breaks may land in _alignPhraseStartsToRun before the shorter reading is taken
// as a disagreement rather than a line -- the same question, asked where nothing pays for it.
const CH_COMFORTABLE_LINE_SYLLABLES = 4;

// One group of stanzas segmented against its own evidence and its own typical line length.
ChScore.prototype._segmentRuns = function (syllables, runs, applyTemplate = false) {
  const { scores, breakCost, scoresByLine } = this._scorePhraseStarts(syllables, runs);
  const { lengthCost, shortLineCost, finalShortLineCost } = this._weights();
  const comfortableLength = CH_COMFORTABLE_LINE_SYLLABLES;
  const maxLength = 16;

  const segment = (run, targetLength, lengthWeight = lengthCost) => {
    const positions = run.syllables.map(syllable => syllable.chordPositions[0]);
    const count = positions.length;
    // A stanza has to be long enough to hold two comfortable lines before splitting it
    // is a question at all
    if (count < comfortableLength * 2) return [];

    // Where a line may begin at all. A phrase never starts inside a word, and a score is keyed
    // by chord position, so breaking there would pay breakCost for another verse's evidence.
    const opensWord = (index) => this._syllableStartsWord(run.syllables[index]);

    // A round marker breaks the line whatever the walk decides, so it goes into the walk
    // rather than being cut in afterwards: with the marker in view an earlier break can be
    // the better split ("Listen, Listen"), and without it the later one wins.
    const forced = new Set();
    for (let index = 1; index < count; index++) {
      if (run.syllables[index].roundMarker) forced.add(index);
    }
    // The last forced break before each position, which is as far back as a line ending
    // there may reach
    const earliestStart = Array(count + 1).fill(0);
    for (let index = 1, previous = 0; index <= count; index++) {
      earliestStart[index] = previous;
      if (forced.has(index)) previous = index;
    }
    // best[j]: cost of covering the first j syllables, cameFrom[j]: the break before j
    const best = Array(count + 1).fill(Infinity);
    const cameFrom = Array(count + 1).fill(-1);
    best[0] = 0;
    for (let j = 1; j <= count; j++) {
      for (let i = Math.max(earliestStart[j], j - maxLength); i <= j - 1; i++) {
        if (best[i] === Infinity) continue;
        if (i > 0 && !opensWord(i)) continue;
        // A break has to pay for itself: without breakCost every position carrying any
        // evidence at all is worth breaking on, and stanzas come out split roughly double
        const evidence = i === 0 ? 0 : (scores.get(positions[i]) ?? 0) - breakCost;
        const lineLength = j - i;
        const short = Math.max(0, comfortableLength - lineLength);
        const shortWeight = j === count ? shortLineCost * finalShortLineCost : shortLineCost;
        const cost = best[i] - evidence
          + lengthWeight * Math.abs(lineLength - targetLength)
          + shortWeight * short;
        if (cost < best[j]) { best[j] = cost; cameFrom[j] = i; }
      }
    }
    if (best[count] === Infinity) return [];
    const breaks = [];
    for (let j = count; j > 0; j = cameFrom[j]) {
      if (cameFrom[j] > 0) breaks.push(cameFrom[j]);
    }
    return breaks.reverse();
  };

  // The song's typical line length: a first pass on evidence alone -- no length prior, so a
  // song whose lines really are short says so -- whose median is the prior the second pass
  // regularizes against. One median for the whole song, since a stanza's own estimate is too
  // noisy to steer by, at the price of a song whose stanzas genuinely differ in length.
  // Re-asked of its own answer until it settles, and bounded in case it oscillates.
  const CH_MAX_TARGET_PASSES = 4;
  let targetLength = 8;
  for (let pass = 0; pass < CH_MAX_TARGET_PASSES; pass++) {
    const lengths = [];
    for (const run of runs) {
      const breaks = segment(run, targetLength, lengthCost * 0.5);
      let previous = 0;
      for (const at of breaks.concat(run.syllables.length)) {
        lengths.push(at - previous);
        previous = at;
      }
    }
    const settled = this._median(lengths) ?? 8;
    if (settled === targetLength) break;
    targetLength = settled;
  }

  // Kept per lyric line rather than merged into one set for the group. Stacked verses are
  // scored together -- that is what lets them reinforce a break -- but they are segmented
  // apart, and each answer is right for the words it was reached from: "I Have Two Ears"
  // divides its first verse after "carry me" and its second after "loving helpers", two
  // syllables apart, because that is where each verse's own sentence ends. Merging them
  // gave both verses both breaks, and left "me" alone on a line.
  // Shared across the stanzas scored together -- a break one verse found is offered to the
  // rest, which is how verses reinforce each other -- alongside what each asked for alone,
  // so a verse can decline one its own words say nothing about (see _alignPhraseStartsToRun).
  // Whether every stanza sung at a position can open a line there. A break has to land on a
  // syllable that opens a word, and stacked verses fit different words to the same notes: in
  // "Behold the Wounds in Jesus' Hands" the note after 'madera,' carries a whole word in
  // verses 1 and 3 ('Él', 'hoy') and the tail of one in verses 2 and 4 ('dad;', 'rá'). A
  // position half the verses cannot break at is a poor answer for the music they share, and
  // that is what tells it from a position they merely disagree about (see
  // _alignPhraseStartsToRun).
  const openInAllLines = new Map();
  for (const run of runs) {
    for (const syllable of run.syllables) {
      const chordPosition = syllable.chordPositions[0];
      const opens = this._syllableStartsWord(syllable);
      openInAllLines.set(chordPosition, (openInAllLines.get(chordPosition) ?? true) && opens);
    }
  }

  // Every position anything sings at, which is what tells a template written against another
  // engraving from one whose positions simply belong to another stanza
  const sungChordPositions = new Set();
  for (const syllable of syllables) {
    for (const chordPosition of syllable.chordPositions ?? []) sungChordPositions.add(chordPosition);
  }

  const shared = new Set();
  const askedByLine = new Map();
  // The subset of those that came from the caller's template, kept apart because they are
  // instruction rather than evidence: _alignPhraseStartsToRun may move one by a syllable,
  // but nothing may drop it (see the neighbourhood collapse there).
  const templatedByLine = new Map();
  // Lines whose stanzas were injected whole, with their own line ends: they take no others'
  const injectedWholeLines = new Set();
  // Where the template lets a line divide but needn't (written as <wbr>)
  const optionalByLine = new Map();
  for (const run of runs) {
    const key = run.lyricLineId ?? '';
    if (!askedByLine.has(key)) askedByLine.set(key, new Set());
    if (!templatedByLine.has(key)) templatedByLine.set(key, new Set());
    // A caller's template is explicit instruction, so it comes before the printed verses --
    // a fact about the score being parsed -- which in turn come before anything inferred.
    // Line ends given with injected syllables are instruction too, just after the template.
    const fromTemplate = applyTemplate ? this._lyricLineBreaksForRun(run, sungChordPositions) : null;
    const templated = fromTemplate?.breaks ?? null;
    for (const chordPosition of fromTemplate?.optional ?? []) this._addToSetMap(optionalByLine, key, chordPosition);
    const injected = applyTemplate && !templated ? this._injectedBreaksForRun(run) : null;
    const instructed = new Set(templated ?? injected?.breaks ?? []);
    let breaks = templated;
    if (!breaks && injected?.complete) {
      breaks = injected.breaks;
      injectedWholeLines.add(key);
    }
    breaks ??= [...new Set([...instructed, ...(this._printedBreaksForRun(run) ?? segment(run, targetLength))])]
      .sort((a, b) => a - b);
    for (const at of breaks) {
      const chordPosition = run.syllables[at].chordPositions[0];
      shared.add(chordPosition);
      askedByLine.get(key).add(chordPosition);
      if (instructed.has(at)) templatedByLine.get(key).add(chordPosition);
    }
  }
  return { starts: shared, askedByLine: askedByLine, openInAllLines: openInAllLines,
    templatedByLine: templatedByLine, injectedWholeLines: injectedWholeLines,
    optionalByLine: optionalByLine, breakCost: breakCost, scoresByLine: scoresByLine };
}

// Walk the song in sung order — through repeats, endings and jumps — yielding one entry
// per chord position visited, so the numbering is defined once. It's load-bearing:
// `ch-expanded-chord-position` indexes into `_scoreData.expandedChordPositions`.
//
// Ranges are passed in rather than read from `_scoreData.sections`, because extraction
// runs before those sections exist — the stanzas it produces are what create them. Each
// `{ start, end, ... }` range is handed back on every entry, so callers can carry their
// own payload. `countPass: false` numbers a range without advancing `passNumber`: an
// intro repeats the song's opening positions, and counting it would shift the verse that
// reuses them.
ChScore.prototype._walkSungChordPositions = function* (ranges, { ecpStart = 0 } = {}) {
  let expandedChordPosition = ecpStart;
  const passCounts = {};
  for (const range of ranges) {
    for (let chordPosition = range.start; chordPosition < range.end; chordPosition++) {
      let passNumber = passCounts[chordPosition] ?? 0;
      if (range.countPass !== false) {
        passNumber += 1;
        passCounts[chordPosition] = passNumber;
      }
      yield { range, chordPosition, expandedChordPosition, passNumber };
      expandedChordPosition += 1;
    }
  }
}

// Make every xml:id in a cloned subtree unique by appending a suffix, repointing the
// @startid/@endid/@plist references that follow it. References are indexed once up
// front: querying per ID instead costs a full subtree scan each time, which is
// quadratic. @plist (arpeg, beamSpan, etc.) holds a space-separated list rather than a
// single id, so references are tracked per token rather than per whole attribute value —
// @startid/@endid are just the one-token case of the same shape.
ChScore.prototype._suffixIds = function (element, suffix) {
  const referencesByTargetId = new Map();
  for (const attribute of ['startid', 'endid', 'plist']) {
    for (const referencingEl of element.querySelectorAll(`[${attribute}]`)) {
      const tokens = referencingEl.getAttribute(attribute).split(/\s+/);
      tokens.forEach((token, tokenIndex) => {
        if (!token.startsWith('#')) return;
        const targetId = token.substring(1);
        if (!referencesByTargetId.has(targetId)) referencesByTargetId.set(targetId, []);
        referencesByTargetId.get(targetId).push([referencingEl, attribute, tokens, tokenIndex]);
      });
    }
  }
  element.setAttribute('xml:id', element.getAttribute('xml:id') + suffix);
  for (const el of element.querySelectorAll('[*|id]')) {
    const previousId = el.getAttribute('xml:id');
    const newId = previousId + suffix;
    el.setAttribute('xml:id', newId);
    for (const [referencingEl, attribute, tokens, tokenIndex] of referencesByTargetId.get(previousId) ?? []) {
      tokens[tokenIndex] = `#${newId}`;
      referencingEl.setAttribute(attribute, tokens.join(' '));
    }
  }
}

// The sung sequence as the finished sections describe it, ready for
// _walkSungChordPositions. Each range carries the section it came from. An introduction
// doesn't advance the pass counter — it repeats the song's own opening positions.
ChScore.prototype._sectionChordPositionRanges = function () {
  const ranges = [];
  for (const sectionInfo of this._scoreData.sections) {
    // Below-sections (verses printed under the music, or a lyric line playback never
    // reached) aren't sung from the staff, even when they carry real chord-position
    // ranges — including them here fed phantom entries into the sung-order walk and
    // ran the full-score expansion replay off the end of its section list.
    if (sectionInfo.placement === 'below') continue;
    for (const chordPositionRange of sectionInfo.chordPositionRanges) {
      ranges.push({ ...chordPositionRange, sectionInfo, countPass: sectionInfo.type !== 'introduction' });
    }
  }
  return ranges;
}

// Chord position ranges carry the lyric line and staves they belong to, the same
// shape _extractLyricStanzas and generateDefaultSection produce — _expandSections
// reads both to link sections to their lyric elements.
ChScore.prototype._newLyricStanza = function (lyricLineId, type, marker, expandedChordPosition) {
  return {
    type: type,
    name: null, // set by _stanzaName once the stanza is complete
    marker: marker,
    lyricsText: '',
    lyricsAnnotated: '',
    // Filled as syllables are added (_addChordPositionRun). Every staff that plays, not just
    // the one the words were read off: @staffNumbers is what _loadMidi filters the note
    // sequence by, so naming one staff silences the accompaniment. Narrowed to the verse's
    // own staves where the stanza becomes a section (see _normalizeSections).
    chordPositionRanges: [],
    expandedChordPositions: expandedChordPosition == null ? [] : [expandedChordPosition, expandedChordPosition + 1],
    lyricLineIds: lyricLineId ? [lyricLineId] : [],
    // Filled as syllables are added; the section paired with this stanza names these
    lyricElements: [],
  };
}

// Characters swapped out of derived lyrics once a stanza is assembled, so what a score
// engraves in a display font comes out as its canonical equivalent. Dingbat circled
// digits are how round markers are engraved; circled digits are what lyrics carry.
ChScore.prototype._findReplace = {
  '➀': '①', '➁': '②', '➂': '③', '➃': '④', '➄': '⑤',
  '➅': '⑥', '➆': '⑦', '➇': '⑧', '➈': '⑨',
};

ChScore.prototype._applyFindReplace = function (text) {
  let result = text;
  for (const [find, replace] of Object.entries(this._findReplace)) {
    result = result.replaceAll(find, replace);
  }
  return result;
}

// The clitic pronouns a language writes with a hyphen only when they are capitalized.
// Indonesian and Malay hyphenate the possessive for deity ("Berkat-Mu", "Darah-Nya") and
// join the ordinary one ("gembalaku", "jalannya"). The capital is the only difference,
// which is why this is a rule and not a word list: _hyphenPositionsTable lowercases every
// key it files, so "Dengan-Ku" and "denganku" would be one entry and one answer.
ChScore.prototype._capitalizedClitics = {
  id: ['Nya', 'Ku', 'Mu'],
  ms: ['Nya', 'Ku', 'Mu'],
};

// Where a clitic starts, as an offset into the word, and whether it is capitalized --
// null where the word ends in no clitic at all. The letter before it has to be one too:
// "'Ku" is the elided pronoun standing alone, not a suffix.
//
// Both answers matter. A capitalized clitic takes a hyphen the engraving never printed,
// and a lowercase one takes none -- so a word list saying otherwise has to be overruled,
// since it filed both spellings under one lowercased key.
ChScore.prototype._cliticAt = function (trimmed, leadingPunctuation) {
  const clitics = this._capitalizedClitics[this._scoreData?.scoreMetadata?.lang];
  if (!clitics) return null;
  for (const clitic of clitics) {
    for (const spelling of [clitic, clitic.toLowerCase()]) {
      const at = trimmed.length - spelling.length;
      if (at > 0 && trimmed.endsWith(spelling)
          && this._patterns.letterOrNumber.test(trimmed[at - 1])) {
        return { offset: at + leadingPunctuation, capitalized: spelling === clitic };
      }
    }
  }
  return null;
}

// After a dash inside a line, how each language's hymnals print the next word: closed up
// ("grace—how") or with the dash spaced on both sides ("kosten – süß"). A line may still
// break after the dash either way. Languages not listed keep the spacing the words have.
ChScore.prototype._dashSpacing = { en: 'closed', tl: 'closed', de: 'spaced', pt: 'spaced', ru: 'spaced' };

// Languages printed without spaces between words (Japanese hymnals close up 93% of the syllables
// a score sets apart); a half-line that may divide still takes an ideographic space.
ChScore.prototype._unspacedLanguages = new Set(['ja']);

// Known words with hyphens for lookup when extracting lyrics ("latter-day"), by
// language (see the `lang` input-data field in ChScore.prototype.load). Four languages,
// the same set _ordinalWords covers: enough to be useful with nothing handed in, without
// the library carrying a dictionary for every language it can render. A caller with a
// real dictionary passes it in through `hyphenatedWords`, which outranks this; a score's
// own printed lyrics (see _parseAndAnnotateMei) outrank both.
//
// Generated from Wiktionary rather than collected by hand, then capped to the likeliest
// words per language, so the lists stay small and say something about the language rather
// than about whichever songs happened to be read.
ChScore.prototype._hyphenatedWords = {
  en: [
    'abiding-place', 'all-conquering', 'all-embracing', 'all-important', 'all-perfect',
    'all-pervading', 'all-powerful', 'all-seeing', 'anglo-american', 'anglo-catholic',
    'anglo-irish', 'awe-inspiring', 'best-known', 'better-known', 'boarding-school',
    'bourton-on-the-water', 'bright-eyed', 'brother-in-law', 'by-and-by', 'christ-child',
    'country-dance', 'country-dances', 'dark-eyed', 'dwelling-place', 'eighty-eighth',
    'eighty-first', 'eighty-second', 'english-speaking', 'far-famed', 'far-flung',
    'father-in-law', 'first-rate', 'forty-fourth', 'forty-second', 'forty-sixth', 'forty-third',
    'franco-prussian', 'god-given', 'golden-haired', 'grief-stricken', 'half-a-dozen',
    'half-century', 'half-dozen', 'half-hour', 'harvest-home', 'heart-stirring', 'heaven-sent',
    'heavenly-minded', 'high-flown', 'high-pitched', 'high-sounding', 'high-spirited',
    'high-stepping', 'ill-feeling', 'ill-natured', 'ill-will', 'last-named', 'less-known',
    'life-giver', 'long-ago', 'long-drawn', 'long-drawn-out', 'long-established', 'long-felt',
    'long-lost', 'longed-for', 'many-colored', 'many-sided', 'matter-of-fact', 'never-dying',
    'newcastle-on-tyne', 'oft-repeated', 'old-time', 'old-world', 'olive-branch', 'one-fourth',
    'one-half', 'one-tenth', 'one-third', 'only-begotten', 'open-air', 'out-of-doors',
    'out-of-the-way', 'pent-up', 'post-homeric', 'present-day', 'resting-place', 'sabbath-day',
    'self-abasement', 'self-assertion', 'self-assertive', 'self-condemned', 'self-confidence',
    'self-confident', 'self-created', 'self-deceiving', 'self-denial', 'self-devotion',
    'self-distrust', 'self-educated', 'self-examination', 'self-inflicted', 'self-moving',
    'self-righteousness', 'self-sacrifice', 'self-satisfied', 'self-seeking',
    'self-sufficiency', 'self-taught', 'serious-minded', 'seventy-second', 'sister-in-law',
    'snow-white', 'soul-destroying', 'stratford-on-avon', 'swaddling-clothes', 'tempest-tossed',
    'thirty-seventh', 'thirty-sixth', 'time-honored', 'twenty-fifth', 'twenty-fourth',
    'twenty-second', 'twenty-third', 'virgin-born', 'well-appointed', 'well-balanced',
    'well-beloved', 'well-established', 'well-fed', 'well-loved', 'well-made', 'well-meant',
    'well-pleased', 'well-proportioned', 'winding-sheet', 'world-famous', 'world-renowned',
    'would-be',
  ],
  fr: [
    'allez-vous-en', 'allez-y', 'allons-nous-en', 'amour-propre', 'appelez-vous',
    'après-demain', 'après-midi', 'arc-en-ciel', 'arcs-en-ciel', 'arrière-pensée', 'arrête-toi',
    'arrêtez-vous', 'arrêtons-nous', 'asseyez-vous', 'asseyons-nous', 'assieds-toi',
    'au-dedans', 'au-delà', 'au-dessous', 'au-dessus', 'au-devant', 'avant-coureur',
    'avant-goût', 'avant-hier', 'avant-propos', 'bas-fonds', 'bas-relief', 'bas-reliefs',
    'bas-ventre', 'beau-frère', 'beau-père', 'beaux-arts', 'beaux-frères', 'belle-mère',
    'belle-soeur', 'belles-lettres', 'bien-aimé', 'bien-aimée', 'bien-aimées', 'bien-aimés',
    'bien-être', 'branle-bas', 'cachez-vous', 'celle-ci', 'celle-là', 'celles-ci', 'celles-là',
    'celui-ci', 'celui-là', 'cerf-volant', 'ceux-ci', 'ceux-là', 'chauve-souris',
    'chauves-souris', 'chef-lieu', 'cherchez-vous', 'château-fort', 'ci-après', 'ci-dessus',
    'ci-devant', 'ci-gît', 'cinquante-deux', 'clair-obscur', 'connaissez-vous',
    'contentons-nous', 'coupe-gorge', 'demandez-vous', 'demandons-nous', 'demi-cercle',
    'demi-dieu', 'demi-dieux', 'demi-douzaine', 'demi-heure', 'demi-mort', 'demi-mot',
    'demi-siècle', 'dernier-né', 'devez-vous', 'devons-nous', 'dix-huit', 'dix-huitième',
    'dix-neuf', 'dix-neuvième', 'dix-sept', 'dix-septième', 'elle-même', 'elles-mêmes',
    'entendez-vous', 'envolez-vous', 'est-il', 'eux-mêmes', 'excuse-moi', 'excusez-moi',
    'fais-toi', 'faisons-nous', 'faites-vous', 'fer-blanc', 'grand-prêtre', 'grand-père',
    'grande-bretagne', 'ici-bas', 'in-folio', 'in-octavo', 'in-quarto', 'ivre-mort',
    'jean-baptiste', 'jean-paul', 'jusque-là', 'jésus-christ', 'laisse-toi', 'laisser-aller',
    'laissez-vous', 'lapis-lazuli', 'lui-même', 'là-bas', 'là-dedans', 'là-dessus', 'là-haut',
    'mi-clos', 'mi-close', 'moi-même', 'mont-blanc', 'mort-nés', 'moyen-âge', 'non-sens',
    'nord-est', 'nord-ouest', 'notre-dame', 'nourris-toi', 'nous-mêmes', 'nouveau-né',
    'nouveau-nés', 'nouvelle-france', 'nu-tête', 'ouï-dire', 'par-ci', 'par-delà',
    'passe-temps', 'perce-neige', 'petit-fils', 'petite-fille', 'petits-enfants', 'petits-fils',
    'peut-être', 'plain-chant', 'plaît-il', 'pont-euxin', 'porte-croix', 'porte-voix',
    'portez-vous', 'premier-né', 'premiers-nés', 'prie-dieu', 'procès-verbal', 'puis-je',
    'quarante-cinq', 'quatre-vingt-dix', 'quatre-vingt-treize', 'quatre-vingts',
    'quelques-unes', 'quelques-uns', 'rappelez-vous', 'rappelle-toi', 'rappelons-nous',
    'rendez-vous', 'rendons-nous', 'rends-toi', 'rez-de-chaussée', 'rouge-gorge',
    'réveille-toi', 'réveillez-vous', 'saint-bernard', 'saint-cyr', 'saint-denis',
    'saint-esprit', 'saint-jacques', 'saint-louis', 'saint-martin', 'saint-pierre',
    'saint-pétersbourg', 'saint-sauveur', 'saint-siège', 'saint-étienne', 'sainte-hélène',
    'sais-tu', 'sang-froid', 'sauf-conduit', 'savez-vous', 'savoir-vivre', 'sers-toi',
    'soi-disant', 'soi-même', 'soixante-cinq', 'soixante-dix', 'soixante-dix-sept',
    'soixante-quatorze', 'sous-marin', 'sous-marine', 'sous-marines', 'sous-marins',
    'souvenez-vous', 'souvenons-nous', 'souviens-toi', 'soyez-vous', 'sud-est', 'sud-ouest',
    'sur-le-champ', 'tais-toi', 'taisez-vous', 'taisons-nous', 'tenez-vous', 'terre-neuve',
    'tiens-toi', 'toi-même', 'tout-puissant', 'tout-puissants', 'toute-puissante',
    'trente-cinq', 'trente-deux', 'trente-quatre', 'trente-six', 'trente-trois', 'trop-plein',
    'trouvez-vous', 'très-haut', 'tête-à-tête', 'va-et-vient', 'va-nu-pieds', 'vas-y',
    'vice-roi', 'vif-argent', 'vingt-cinq', 'vingt-cinquième', 'vingt-deux', 'vingt-deuxième',
    'vingt-huit', 'vingt-neuf', 'vingt-quatre', 'vingt-quatrième', 'vingt-sept',
    'vingt-septième', 'vingt-six', 'vingt-sixième', 'vingt-trois', 'vis-à-vis', 'vois-tu',
    'vous-même', 'vous-mêmes', 'voyez-vous', 'à-peu-près',
  ],
  pt: [
    'além-mar', 'amo-te', 'amor-perfeito', 'arrepender-se', 'ave-maria', 'ave-marias',
    'beira-mar', 'bem-aventurada', 'bem-aventurado', 'bem-aventurados', 'chamo-me',
    'confrange-se', 'diga-se', 'el-rei', 'guarda-roupa', 'guarda-sol', 'hei-de', 'hás-de',
    'hão-de', 'leia-se', 'lembra-se', 'lembra-te', 'lembrai-vos', 'lembrando-se', 'lembrar-me',
    'lembrar-se', 'lembrava-me', 'lembrei-me', 'lembro-me', 'lembrou-se', 'lusco-fusco',
    'madre-silva', 'mal-estar', 'matar-me', 'meia-luz', 'meia-noite', 'meio-dia', 'porta-voz',
    'pára-raios', 'pôr-do-sol', 'rendez-vous', 'sente-se', 'sentem-se', 'senti-me', 'sentia-me',
    'sentia-se', 'sentiam-se', 'sentimo-nos', 'sentindo-se', 'sentir-me', 'sentir-se',
    'sentira-se', 'sentiu-se', 'sexta-feira', 'sinto-me', 'sobre-humano', 'sol-pôr', 'viso-rei',
    'vol-o', 'zig-zag',
  ],
};

// The table each language's list above builds, kept once rather than per score. The list
// is prototype data and never changes, so neither does what it indexes to.
ChScore.prototype._builtInHyphenPositions = new Map();

// Hyphen-like characters seen in Finale-exported MEI: plain hyphen-minus, plus the
// typographic and non-breaking variants -- a compound word can land whole on one
// note (keeping its own hyphen character) or get split across several (see
// _wordBuilder's trailingHyphen below, built from this same set).
ChScore.prototype._hyphenCharacters = '-‐‑';

// What counts as punctuation at a word's edges. _hyphenPositionsTable trims it off
// every token it files, and _insertKnownHyphens off every word it looks up, so the two
// agree on a key no matter what quotes or sentence punctuation a word is printed with.
ChScore.prototype._punctuationCharacter = '[^\\p{L}\\p{N}]';

// A single printed line longer than this reads as a legal notice or performance
// instruction, not a lyric line.
ChScore.prototype._longLineThreshold = 70;

// A MusicXML <credit-type> as a text block's type: resource-parser's own (title, supertitle,
// subtitle, number, attribution, footnote, stanza, capo), and MusicXML's "page number". Any
// other, or none, leaves the block to be classified from its text: engravers use MusicXML's
// other types loosely (optional-line-test-song's "*Alternate text..." footnote is "rights").
ChScore.prototype._creditTypes = {
  'title': 'title', 'supertitle': 'supertitle', 'subtitle': 'subtitle',
  'number': 'number', 'page number': 'number',
  'attribution': 'attribution', 'footnote': 'footnote', 'stanza': 'stanza', 'capo': 'capo',
};

// How far apart two printed text blocks can sit and still count as one row (or one
// column) when _getScoreMetadata puts them in reading order. Both are MusicXML tenths,
// as `default-x`/`default-y` are, so they assume scores at a comparable <scaling> --
// true across both corpora, where these were calibrated: a row tolerance wide enough
// for side-by-side verses engraved a tenth or two apart vertically, and a column
// tolerance wide enough for a column whose blocks don't share an exact left edge.
ChScore.prototype._sameRowTolerance = 10;
ChScore.prototype._sameColumnTolerance = 100;

// Regular expressions
ChScore.prototype._patterns = {
  // A two-part song's later part's words in the verse every part sings ("[Verse 3b]"; see _extractLyricStanzas)
  laterPartStanza: /^\[Verse (\d+)([b-z])\]$/m,
  // A line of supplied lyrics that's only a section header ("[Verse 1]")
  stanzaHeader: /^\s*\[[^\]]*\]\s*$/,
  // Verse markers and styling in text blocks
  verseMarker: /^\s*\d{1,2}\s*[.)]/,
  stylingMarkup: /<\/?(?:em|strong)>/g,
  capoMark: /^capo\b[\s:.,-]*\d+[\s:.,-]*$/i,
  // A hymn/song number, optionally followed by a hyphen and/or letter
  standaloneNumber: /^\d+-?[A-Za-z]?$/,
  // What separates a credit's label from the name after it, in _attributionWords: a colon,
  // its fullwidth form, or Armenian's. The spacing form takes the space French puts before it.
  creditLabel: /[:：՝]$/,
  separatorSpacing: /\s+([:：՝])/g,

  // Round numbers and ostinato directions
  roundMarker: /^[➀-➈]$/,
  ostinato: /ostinato/i,

  // Metronome mark, as a single tempo or a range
  tempoRange: /=\s*(\d+)(?:\s*[-–]\s*(\d+))?/,

  // Accidentals and superscripts in chord symbols
  chordFlat: /♭|b/g,
  chordSharp: /♯|#/g,
  chordDigits: /\d+/g,
  // A chord written as words ("Do", "sol m7", "(fa♯ dim)", "Re/La", "(G)", "Dsus4(add2)"): the
  // opening parenthesis, the root in solfège or by letter and its accidental, the printed quality,
  // the bass and its accidental, and the closing parenthesis
  wordChord: /^(\(?)(do|re|mi|fa|sol|la|si|[A-G])([#♯b♭]?)( ?(?:m(?:aj)?)?(?:7|9)?(?:dim7?|aug)?(?:sus[24])?(?:\(?(?:add\d+|[#♯b♭]\d+)\)?)*)(?: ?\/ ?(do|re|mi|fa|sol|la|si|[A-G])([#♯b♭]?))?(\)?)$/i,

  // Phrase punctuation, allowing a closing quote or bracket after it
  phrasePunctuation: /[.,:;?!—–…]["'’”\)\]]*$/u,
  // A name's initial ("Joseph F. Smith", "Heber J. Grant"), whose period ends nothing
  initialAbbreviation: /^\p{L}\.["'’”\)\]]*$/u,

  // The two character sets above, as patterns
  hyphen: new RegExp(`[${ChScore.prototype._hyphenCharacters}]`),
  punctuationAtEdges: new RegExp(
    `^${ChScore.prototype._punctuationCharacter}+|${ChScore.prototype._punctuationCharacter}+$`, 'gu'),
  leadingPunctuation: new RegExp(`^${ChScore.prototype._punctuationCharacter}*`, 'u'),
  // The same class the other way round: anything that is not punctuation
  letterOrNumber: new RegExp(ChScore.prototype._punctuationCharacter.replace('^', ''), 'u'),

  // A syllable that is nothing but a dash: a verse holding still where another sings ("—"
  // under the pickup verse 1 sings), not a word
  holdDash: /^[—–]+$/,

  // Combining marks, left behind by an NFD decomposition once the base letter is out
  diacriticMarks: /[̀-ͯ]/g,

  // Everything a fold for *matching* drops. Symbols because nothing sung is one, digits
  // because a printed verse number ("3. Sweet hour") isn't sung either -- dropping it is
  // what lines a printed line up with the syllables.
  matchingStrip: /[̀-ͯ\p{P}\p{N}\p{S}]/u,

  // The apostrophe spelled one way, whichever the engraver used
  apostrophes: /['‘’ʼ]/g,
};

// A dictionary of hyphenated words, indexed by the word with its hyphens removed and
// lowercased, to the character positions (into that stripped word) a hyphen goes
// back at. `words` are already-hyphenated tokens (e.g. the hard-coded list below);
// `texts` are printed prose to scan for hyphenated words instead (e.g. a score's own
// title/lyrics). Leading/trailing punctuation is trimmed off each scanned token so a
// word inside quotes/guillemets or followed by sentence punctuation (e.g.
// "« Ében-Ézer »,") is still found.
ChScore.prototype._hyphenPositionsTable = function (words, texts = []) {
  const hyphenChars = ChScore.prototype._patterns.hyphen;
  const scannedWords = texts
    .flatMap(text => text.split(/\s+/))
    .map(token => token.replace(ChScore.prototype._patterns.punctuationAtEdges, ''));

  // Scanned words first, so a score's own printed hyphenation wins over the
  // hard-coded list on a conflict -- whichever is seen first for a given word claims
  // the table entry, and everything after (a repeated chorus, or a hard-coded word
  // the score's own text already covers) is skipped rather than recomputed. The two
  // are read in turn rather than concatenated, so a list of thousands isn't copied
  // to be walked once.
  const table = {};
  for (const source of [scannedWords, words]) {
    for (const word of source) {
      if (!hyphenChars.test(word)) continue;

      const parts = word.split(hyphenChars);
      const dehyphenated = parts.join('').toLowerCase();
      if (Object.hasOwn(table, dehyphenated)) continue;

      const positions = [];
      let position = 0;
      for (const part of parts.slice(0, -1)) {
        position += part.length;
        positions.push(position);
      }
      table[dehyphenated] = positions;
    }
  }
  return table;
}

// Restore a known compound word's hyphen(s) once its syllables are rejoined, so
// "latterday" becomes "latter-day" again. Case is left as the syllables spelled
// it; only where the hyphens go is looked up. Punctuation is trimmed off the edges
// before looking up, the way _hyphenPositionsTable trims what it files, so a word
// ending a line ("AdamondiAhman.") still matches -- and since the looked-up positions
// count from the first letter, anything trimmed off the front shifts them back.
ChScore.prototype._insertKnownHyphens = function (word, offsets = null) {
  let result = word;
  for (const at of (offsets ?? this._knownHyphenOffsets(word)).slice().reverse()) {
    result = `${result.slice(0, at)}-${result.slice(at)}`;
  }
  return result;
}

// Where _insertKnownHyphens would put its hyphens, as offsets into the word. Read on its
// own so the annotated reading of a word can place the same hyphens around its markers.
ChScore.prototype._knownHyphenOffsets = function (word) {
  return this._knownHyphens(word).offsets;
}

// The same offsets, with where they came from: 'printed' if the score's own title or stanza
// text spells the word hyphenated, 'table' if only a word list does. Read in one pass because
// trimming and lowercasing a word to look it up is the per-word cost of hyphenation, and
// doing it twice to answer two questions about one lookup is half that cost wasted.
ChScore.prototype._knownHyphens = function (word) {
  const leadingPunctuation = word.match(this._patterns.leadingPunctuation)[0].length;
  const trimmed = word.replace(this._patterns.punctuationAtEdges, '');
  const folded = trimmed.toLowerCase();
  const hyphenPositions = this._scoreData?.hyphenPositions?.[folded];
  // `trimmed` and the shift come back too: reading a word's clitic needs the same two,
  // and trimming twice is the per-word cost this function was merged to stop paying
  return {
    trimmed: trimmed,
    leadingPunctuation: leadingPunctuation,
    offsets: (hyphenPositions ?? []).map(position => position + leadingPunctuation),
    source: hyphenPositions
      ? (this._scoreData.printedHyphenWords?.has(folded) ? 'printed' : 'table') : null,
  };
}

// Every chord position a section covers needs a marker, so what is shown against the lyrics --
// guitar chords over a lyrics view, say -- has somewhere to go wherever the section plays. A
// wordless section, the run before its first syllable, and music _fillSectionGaps added all
// lack one; unbroken runs of them are marked a run at a time. lyricsText is untouched.
ChScore.prototype._markSectionChordPositions = function () {
  for (const section of this._scoreData.sections ?? []) {
    // The positions its markers already anchor, read back off them
    const marked = new Set();
    for (const match of String(section.lyricsAnnotated ?? '').matchAll(/data-ch-chord-position="([^"]*)"/g)) {
      for (const chordPosition of match[1].split(' ')) {
        if (chordPosition) marked.add(Number.parseInt(chordPosition));
      }
    }
    const unmarked = [];
    for (const chordPositionRange of section.chordPositionRanges ?? []) {
      for (let cp = chordPositionRange.start; cp < chordPositionRange.end; cp++) {
        if (!marked.has(cp)) unmarked.push(cp);
      }
    }
    if (unmarked.length === 0) continue;

    // One marker per unbroken run, naming every position in it, and every expanded position
    // this section plays them at -- the same reading a syllable held over several positions
    // gets. An unexpanded score answers with the printed positions themselves.
    const markersFor = (chordPositions) => {
      let markers = '';
      for (let at = 0; at < chordPositions.length;) {
        let to = at + 1;
        while (to < chordPositions.length && chordPositions[to] === chordPositions[to - 1] + 1) to += 1;
        const run = chordPositions.slice(at, to);
        const expandedChordPositions = [];
        for (const cp of run) {
          const played = this._scoreData.chordPositions[cp]?.expandedChordPositions?.[section.sectionId] ?? [];
          for (const ecp of played) expandedChordPositions.push(ecp);
        }
        markers += this._syllableMarker({ chordPositions: run, expandedChordPositions });
        at = to;
      }
      return markers;
    };
    if (!section.lyricsAnnotated) {
      section.lyricsAnnotated = markersFor(unmarked);
      continue;
    }
    // Played before the first word, or after the last: the words themselves stay put
    const firstMarked = Math.min(...marked);
    section.lyricsAnnotated = markersFor(unmarked.filter(cp => cp < firstMarked))
      + section.lyricsAnnotated
      + markersFor(unmarked.filter(cp => cp >= firstMarked));
    // The first part's entry is the section's own words
    if (section.partLyrics?.[0]) section.partLyrics[0].lyricsAnnotated = section.lyricsAnnotated;
  }
}

// A syllable's marker: an empty span saying where it is sung, which is what makes the
// annotated reading of the lyrics followable during playback.
ChScore.prototype._syllableMarker = function (syllable) {
  return `<span data-ch-chord-position="${(syllable.chordPositions ?? []).join(' ')}"`
    + ` data-ch-expanded-chord-position="${(syllable.expandedChordPositions ?? []).join(' ')}"`
    + ` data-ch-lyric-line-id="${(syllable.lyricLineIds ?? []).join(' ')}"></span>`;
}

// The annotated spelling of a built word, derived once: the plain and annotated renderings
// and the word records all ask for it, and it has to be the same string in each.
ChScore.prototype._annotatedWord = function (word) {
  word.annotated ??= this._annotateWord(word.segments, word.plain, word.hyphenOffsets);
  return word.annotated;
}

// A word rebuilt from its syllables with each one's marker in front of it, hyphenated the
// same way the plain reading is. The hyphen goes outside the marker, so the syllable the
// marker names starts at its own first letter.
ChScore.prototype._annotateWord = function (segments, word, hyphenOffsets) {
  const markersByOffset = new Map();
  let offset = 0;
  for (const segment of segments) {
    if (segment.marker) markersByOffset.set(offset, (markersByOffset.get(offset) ?? '') + segment.marker);
    offset += segment.text.length;
  }

  let annotated = '';
  for (let at = 0; at <= word.length; at++) {
    if (hyphenOffsets.has(at)) annotated += '-';
    if (markersByOffset.has(at)) annotated += markersByOffset.get(at);
    if (at < word.length) annotated += word[at];
  }
  return annotated;
}

// Joins syllables into words. MEI marks each syllable's position within its
// word with @wordpos: i(nitial), m(edial), t(erminal), s(ingle).
ChScore.prototype._wordBuilder = function () {
  const self = this;
  const trailingHyphen = new RegExp(`[${self._hyphenCharacters}\\s]+$`);
  // A hyphen typed inside a syllable comes through as the engraver typed it, so one
  // compound can arrive spelled with U+2010, U+2011 or U+002D depending on the score.
  // Lyrics assembled here use the ordinary hyphen throughout -- the one
  // _insertKnownHyphens puts back -- so a word reads the same however it was engraved.
  // A score's own printed text is left alone: that is a copy of the page, not lyrics.
  const anyHyphen = new RegExp(`[${self._hyphenCharacters}]`, 'g');
  // { text, segments, italic, bold, endsLine, endsWithWordBreak }. `segments` is the word's syllables, each
  // with the marker saying where it is sung, so the same word can be rendered plain or
  // annotated. Styling is merged into <em>/<strong> spans when rendering.
  const words = [];
  // Where a word's syllables join, as offsets into it: one fewer than it has syllables.
  const syllableBoundaries = (segments) => {
    const boundaries = [];
    let offset = 0;
    for (const segment of segments.slice(0, -1)) {
      offset += segment.text.length;
      boundaries.push(offset);
    }
    return boundaries;
  };
  const hyphenated = (plain, segments) => {
    // A hyphen the engraving dropped is one that fell on a syllable boundary -- that is why
    // it was never printed. So a word list offering one anywhere else has matched the wrong
    // word, and the offer is refused rather than spelling the word in a way nothing sings.
    const boundaries = syllableBoundaries(segments);
    const { trimmed, leadingPunctuation, offsets: known, source } = self._knownHyphens(plain);
    // A hyphen injected after its syllable (HYPHEN) is the word's own, whatever a list says
    const injected = boundaries.filter((_, index) => segments[index].hyphen);
    const offsets = [...new Set([...known.filter(offset => boundaries.includes(offset)), ...injected])];
    // The clitic decides its own hyphen, whichever way a word list voted: it is the only
    // reader here that can see the capital the two spellings differ by.
    const clitic = self._cliticAt(trimmed, leadingPunctuation);
    let ruledOffset = null;
    if (clitic) {
      if (clitic.capitalized) {
        if (boundaries.includes(clitic.offset) && !offsets.includes(clitic.offset)) {
          offsets.push(clitic.offset);
          ruledOffset = clitic.offset;
        }
      } else {
        const at = offsets.indexOf(clitic.offset);
        if (at !== -1) offsets.splice(at, 1);
      }
    }
    offsets.sort((a, b) => a - b);
    // A hyphen the engraver typed inside a syllable is already in `plain`; a restored one
    // is not. Both are reported, told apart by where they came from, so a reader can tell
    // a hyphen the score vouches for from one a word list guessed at.
    const engraved = [];
    if (self._patterns.hyphen.test(plain)) {
      for (let at = 0; at < plain.length; at++) {
        if (self._hyphenCharacters.includes(plain[at])) {
          engraved.push({ offset: at, source: 'engraved' });
        }
      }
    }
    return {
      text: self._insertKnownHyphens(plain, offsets),
      plain: plain,
      boundaries: boundaries,
      hyphenOffsets: new Set(offsets),
      hyphens: [...engraved, ...offsets.map(offset => ({
        offset, source: offset === ruledOffset ? 'rule' : injected.includes(offset) ? 'injected' : source,
      }))].sort((a, b) => a.offset - b.offset),
    };
  };
  let partial = '';
  let complete = null;
  let partialSegments = [];
  let partialItalic = false;
  let partialBold = false;

  return {
    add(text, wordpos, italic, bold, marker = null, hyphen = false) {
      const syllable = text.replace(trailingHyphen, '').replace(anyHyphen, '-');
      if (!syllable) return;
      complete = null;
      if (wordpos === 'i' || wordpos === 'm') {
        partial += syllable;
        partialSegments.push({ marker: marker, text: syllable, hyphen: hyphen });
        partialItalic = partialItalic || italic;
        partialBold = partialBold || bold;
      } else if (partial) {
        // A hyphen means the word continues, even where a score marks the
        // continuing syllable inconsistently — @wordpos="s" in a second ending
        // where the first ending marks the same syllable "t".
        const joinedSegments = [...partialSegments, { marker: marker, text: syllable }];
        words.push({
          ...hyphenated(partial + syllable, joinedSegments),
          segments: joinedSegments,
          italic: partialItalic || italic,
          bold: partialBold || bold,
        });
        partial = '';
        partialSegments = [];
        partialItalic = false;
        partialBold = false;
      } else {
        words.push({
          ...hyphenated(syllable, [{ marker: marker, text: syllable }]),
          segments: [{ marker: marker, text: syllable }],
          italic, bold,
        });
      }
    },
    // End the current line, or (addWordBreak) allow it to divide there, written as <wbr>.
    // Marked on the last word rather than pushed as its own entry, so a break can't land
    // inside a word still being assembled in `partial`.
    breakLine(flag = 'endsLine') {
      complete = null;
      const last = words.at(-1);
      if (last && !partial) last[flag] = true;
    },
    addWordBreak() { this.breakLine('endsWithWordBreak'); },
    // A round marker stands on its own before the word it marks, and is never styled
    // with it
    addRoundMarker(text) {
      if (!text) return;
      complete = null;
      if (partial) {
        partial = `${text} ${partial}`;
        partialSegments.unshift({ marker: null, text: `${text} ` });
      } else {
        words.push({
          ...hyphenated(text, [{ marker: null, text: text }]),
          segments: [{ marker: null, text: text }],
          italic: false, bold: false,
        });
      }
    },
    // Both readings come out of one walk: `annotated` decides whether each word is written
    // plainly or with its syllable markers in place. Everything else -- how words join into
    // styled runs, where lines break -- is the same either way.
    // Every word, including one still being assembled -- a stanza can end mid-word where
    // the last syllable is marked as continuing. Read three times per stanza (plain,
    // annotated, records), so the trailing word is assembled once and kept.
    all() {
      if (!complete) {
        complete = partial
          ? words.concat({
              ...hyphenated(partial, partialSegments), segments: partialSegments,
              italic: partialItalic, bold: partialBold,
            })
          : words;
      }
      return complete;
    },
    // The words as data rather than text, in the order they are sung: what each one is
    // spelled as plainly and annotated, where its syllables join, and the hyphens it
    // already carries. A reader with a dictionary can weigh a joined word against its
    // syllable boundaries without re-deriving them from the markup.
    records() {
      return this.all().map(word => ({
        plain: word.plain,
        text: word.text,
        annotated: self._annotatedWord(word),
        boundaries: word.boundaries,
        hyphens: word.hyphens,
      }));
    },
    render(annotated) {
      const all = this.all();

      // A space between words, or ' <wbr>' where the line may divide (SPACE_TAB); none after
      // a dash where the language closes it up (_dashSpacing), and none at all in a language
      // printed without spaces (_unspacedLanguages) but an ideographic one where the line may divide.
      const lang = self._scoreData.scoreMetadata?.lang;
      const dashSpacing = self._dashSpacing[lang] ?? null;
      const unspaced = self._unspacedLanguages.has(lang);
      const endsWithDash = (word) => /[—–]$/.test(word.text);
      const space = (word) => (unspaced ? (word.endsWithWordBreak ? '\u3000' : '')
        : dashSpacing === 'closed' && endsWithDash(word) ? '' : ' ')
        + (word.endsWithWordBreak ? '<wbr>' : '');

      // A styling change doesn't happen mid-word, so consecutive words with the
      // same styling are one <em>/<strong> span — "one, two, three." stays a
      // single run instead of three, matching how it's engraved. A run never
      // spans a line break, so the markup stays inside its own line.
      const runs = [];
      for (const word of all) {
        let wordText = annotated ? self._annotatedWord(word) : word.text;
        if (dashSpacing === 'spaced' && endsWithDash(word)) wordText = wordText.replace(/(\S)([—–])$/, '$1 $2');
        const current = runs.at(-1);
        if (current && !current.lastWord.endsLine && current.italic === word.italic && current.bold === word.bold) {
          current.text += `${space(current.lastWord)}${wordText}`;
          current.lastWord = word;
        } else {
          runs.push({ text: wordText, italic: word.italic, bold: word.bold, lastWord: word });
        }
      }

      let text = '';
      for (const run of runs) {
        let piece = run.text;
        if (run.bold) piece = `<strong>${piece}</strong>`;
        if (run.italic) piece = `<em>${piece}</em>`;
        text += piece + (run.lastWord.endsLine ? '\n' : space(run.lastWord));
      }
      return text.trim();
    },
    text() { return this.render(false); },
    annotatedText() { return this.render(true); },
  };
}

// Whether a run is an anacrusis leading into the one after it, read off the music
// rather than the label. Three things have to hold, and together they are what a pickup
// before a repeat looks like: the fragment is sung in one place, immediately before the
// stanza it leads into, and fits inside a single measure — an anacrusis is the tail of
// the measure before the repeat barline, not a phrase. Measured in measures rather than
// counted in chord positions, so a dense accompaniment under two syllables can't defeat
// it: "Gethsemane" spans 37 measures where a real pickup spans one.
ChScore.prototype._isPickupFragment = function (run, next) {
  // A pickup is sung in one unbroken range, recorded the way its stanza would be
  const ranges = [];
  for (const syllable of run.syllables) {
    for (const chordPositionRun of syllable.chordPositionRuns) {
      this._addChordPositionRun(ranges, chordPositionRun, syllable.lyricLineIds ?? [], []);
    }
  }
  const [span] = ranges;
  const nextStart = next?.syllables[0]?.chordPositionRuns[0]?.[0];
  if (ranges.length !== 1 || nextStart == null) return false;

  // Sung immediately before it, and only split off because playback jumped back into
  // the repeat to reach the words the fragment leads into
  if (run.syllables.at(-1).expandedChordPositions.at(-1) + 1 !== next.syllables[0].expandedChordPositions[0]) {
    return false;
  }
  if (nextStart >= span.end) return false;

  // One measure, however many <measure> elements it is written in: a fragment that crosses
  // the seam of a measure written in two is still inside one measure
  const measureIndex = this._scoreData.chordPositions[span.start]?.measureIndex;
  return measureIndex != null
    && measureIndex === this._scoreData.chordPositions[span.end - 1]?.measureIndex;
}

// Merge pickup fragments into the verse they belong to, before the words are built. A hymn
// often engraves the next verse's first syllables on a pickup before a repeat, so they arrive
// as a run of their own — sung before the verse they belong to, and split off from it by the
// jump back into the repeat. Which verse that is can be printed ("2." on lyric line 1, "Were
// You There"), printed on the line it already names ("2." on lyric line 2, "Because"),
// or not printed at all ("I'm Trying to Be like Jesus"). Only the first is a label
// question; the other two are settled by _isPickupFragment reading the music. `joins` collects
// each verse's first syllable after a pickup, where no line may break.
ChScore.prototype._mergePickupRuns = function (runs, joins) {
  const markerOf = (run) => run?.syllables.find(syllable => syllable.label)?.label ?? null;
  const merged = [];
  let pickup = [];

  for (let r = 0; r < runs.length; r++) {
    const run = pickup.length ? { ...runs[r], syllables: [...pickup, ...runs[r].syllables] } : runs[r];
    pickup = [];
    const next = runs[r + 1];
    const number = this._markerNumber(markerOf(run));
    const lineNumber = this._verseLineNumber(run.lyricLineId);
    const nextLineNumber = this._verseLineNumber(next?.lyricLineId);

    // Whatever the label says, the fragment can only join a stanza of its own kind that
    // hasn't been numbered as a verse in its own right. Where sections were given and the next
    // one starts after a fragment that starts none, the fragment's type is only the section
    // it is engraved in, and says nothing either way.
    const opensNextSection = next?.syllables[0]?.startsSection && !run.syllables[0]?.startsSection;
    const nextTakesPickup = Boolean(next)
      && (next.type === run.type || opensNextSection)
      && this._markerNumber(markerOf(next)) === null;

    // A numbered label naming the verse it leads into. Where the label only names the
    // line the fragment already sits on, it says nothing on its own, so the music has to.
    const labelled = number !== null && nextLineNumber === number
      && (number !== lineNumber || this._isPickupFragment(run, next));

    // No label at all: the music is the only evidence there is.
    const unlabelled = number === null && nextLineNumber === lineNumber
      && this._isPickupFragment(run, next);

    if (nextTakesPickup && (labelled || unlabelled)) {
      joins.add(next.syllables[0]);
      pickup = run.syllables;
      continue;
    }
    merged.push(run);
  }

  return merged;
}

ChScore.prototype._markerNumber = function (marker) {
  const match = /(\d+)/.exec(marker ?? '');
  return match ? Number.parseInt(match[1]) : null;
}

// Whether a verse (or syllable) opens a word rather than continuing one. Continuations
// carry no label of their own, so callers tracking a word-level mark reset on a word start.
ChScore.prototype._startsWord = function (lyricElementOrSyl) {
  const syl = lyricElementOrSyl.matches('syl') ? lyricElementOrSyl : lyricElementOrSyl.querySelector('syl:not(:empty)');
  return !['m', 't'].includes(syl?.getAttribute('wordpos'));
}

// The number a verse's own label carries ("2." → 2), or null where it has none
ChScore.prototype._verseLabelNumber = function (lyricElement) {
  return this._markerNumber(lyricElement.querySelector('label')?.textContent);
}

// The verse a labelled pickup leads into, or null where the label opens its own line's verse.
// A pickup is labelled for another verse than its line's ("(3.)" on verse 1's line), or, where
// lyric@n is the label, closes its ending or section after other words there: only
// continuations and other labelled words follow it.
ChScore.prototype._pickupVerseNumber = function (lyricElement) {
  const labelNumber = this._verseLabelNumber(lyricElement);
  if (labelNumber == null) return null;
  if (labelNumber !== this._verseLineNumber(lyricElement.getAttribute('ch-lyric-line-id'))) return labelNumber;
  const container = lyricElement.closest('ending, section');
  if (!container) return null;
  const staff = lyricElement.closest('staff')?.getAttribute('n');
  const chordPositionOf = (element) => Number.parseInt(element.closest('[ch-chord-position]')?.getAttribute('ch-chord-position'));
  const at = chordPositionOf(lyricElement);
  let wordsBefore = false;
  for (const other of container.querySelectorAll(`staff[n="${staff}"] verse`)) {
    if (!other.querySelector('syl:not(:empty)')) continue;
    const chordPosition = chordPositionOf(other);
    if (chordPosition < at) wordsBefore = true;
    else if (chordPosition > at && this._startsWord(other) && this._verseLabelNumber(other) == null) return null;
  }
  return wordsBefore ? labelNumber : null;
}

// Each lyric element of a labelled pickup, with the verse it leads into. The label sits on a
// word's first syllable only, so it holds on its line until the next word starts.
ChScore.prototype._pickupVerses = function (lyricElements) {
  const pickupVerses = new Map();
  const pickupVerseByLine = {};
  for (const lyricElement of lyricElements) {
    const lyricLineId = lyricElement.getAttribute('ch-lyric-line-id');
    if (this._startsWord(lyricElement)) pickupVerseByLine[lyricLineId] = this._pickupVerseNumber(lyricElement);
    if (pickupVerseByLine[lyricLineId] != null) pickupVerses.set(lyricElement, pickupVerseByLine[lyricLineId]);
  }
  return pickupVerses;
}

// The staves that play in a given verse -- accompaniment included, so "playing", not
// "singing". A section must not claim a descant that joins in later: @staffNumbers is what
// _loadMidi filters the note sequence by, so a staff named here sounds and one left out does not.
ChScore.prototype._stavesPlayingIn = function (verseNumber) {
  const entersAt = this._scoreData.staffEntersAtVerse ?? new Map();
  const verse = Number.parseInt(verseNumber);
  return this._scoreData.staffNumbers
    .filter(staffNumber => (entersAt.get(staffNumber) ?? 1) <= (Number.isNaN(verse) ? 1 : verse));
}

// What a stanza is called: "Verse 2", "Chorus", or "Section" where the score says
// nothing. Settles what the name is read from as it goes — a numbered lyric line is a
// verse even with no verse@label, and a marker keeps only its digits. Stanza or section.
ChScore.prototype._stanzaName = function (stanza) {
  if (!stanza.type && stanza.marker) stanza.type = 'verse';
  // Nothing classified it and the score numbers no verses, so there is no scheme for it to
  // be an exception to: sung words with nothing else said about them are a verse. A score
  // that does label its verses is left alone -- an unclassified stanza there is a real
  // question about which passage it is, not a missing default.
  if (!stanza.type && !this._scoreData.features?.hasInlineVerseNumbers) {
    stanza.type = 'verse';
  }
  if (stanza.marker) stanza.marker = this._cleanMarker(stanza.marker);

  if (stanza.type === 'verse') {
    // The lyric line stands in for display only. Leaving @marker alone keeps it
    // honest: a repeated passage that prints one lyric line is verse 1's words
    // sung again, not evidence of which verse is meant.
    return `Verse ${stanza.marker || this._verseLineNumber(stanza.lyricLineIds?.[0]) || ''}`.trim();
  }
  // Types are stored lowercase ("chorus", "bridge") and displayed capitalized
  return stanza.type ? stanza.type.charAt(0).toUpperCase() + stanza.type.slice(1) : 'Section';
}

// A verse number as engraved carries the punctuation that goes with it: "2.", "(3."
ChScore.prototype._cleanMarker = function (marker) {
  return String(marker ?? '').replace(/[().]/g, '').trim();
}


/********************** Private methods: utilities **********************/

// Semitones above C for each pitch name, and what each accidental adds to it
ChScore.prototype._pitchClasses = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
ChScore.prototype._accidOffsets = {
  n: 0, s: 1, f: -1, ss: 2, x: 2, ff: -2, sx: 3, xs: 3, ts: 3, tf: -3, ns: 1, nf: -1,
};

// Get MIDI pitch from note element attributes (Verovio provides this in getMIDIValuesForElement(), but calculating it here is more performant than many repeated requests across the WASM-boundary)
ChScore.prototype._getMeiPitch = function (meiElement) {
  const pname = meiElement.getAttribute('pname');
  if (!pname) return undefined;
  const pitchClass = this._pitchClasses[pname.toLowerCase()];
  if (pitchClass === undefined) return undefined;
  const octave = Number.parseInt(meiElement.getAttribute('oct.ges') ?? meiElement.getAttribute('oct'));
  if (Number.isNaN(octave)) return undefined;
  // The accidental can be written on the note or on a child <accid> element
  const accidElement = meiElement.querySelector('accid');
  const accid = meiElement.getAttribute('accid.ges')
    ?? accidElement?.getAttribute('accid.ges')
    ?? meiElement.getAttribute('accid')
    ?? accidElement?.getAttribute('accid');
  return 12 * (octave + 1) + pitchClass + (accid ? (this._accidOffsets[accid] ?? 0) : 0);
}

// Convert qstamp (0-based position in quarter notes, relative to song) to tstamp (1-based position in time signature denominator notes, relative to measure)
ChScore.prototype._qstampToTstamp = function (startQ, measureStartQ, timeSignatureDenominator) {
  const quartersPerBeat = 4 / timeSignatureDenominator;
  const tstamp = ((startQ - measureStartQ) / quartersPerBeat) + 1;
  return tstamp;
}

// The inverse: tstamp back to qstamp, clamped to the measure it is addressed to. A tstamp
// written past the end of a short measure -- an engraver's pickup counted from a full one --
// lands on the measure's last position rather than running into the next one.
ChScore.prototype._tstampToQstamp = function (tstamp, measureStartQ, measureEndQ, timeSignatureDenominator) {
  const quartersPerBeat = 4 / timeSignatureDenominator;
  return Math.min(measureEndQ, measureStartQ + ((tstamp - 1) * quartersPerBeat));
}

// The chord position a measure number and beat name (the reverse of a chord position's
// measureBeat). The number is not a position -- `0` exists, and a score without a pickup starts
// at 1 -- so it is resolved through the measures rather than used to subscript. The beat is counted from the measure's start and runs
// on through however many sub-measures it is written in, which is what makes the split
// invisible. `qstamps` is for callers reading a position before the chord positions are built.
ChScore.prototype._measureBeatToChordPosition = function (measureNumber, beat, qstamps = null) {
  const measure = (this._scoreData.measures ?? [])
    .find(candidate => candidate.measureNumber === String(measureNumber));
  if (!measure || !Number.isFinite(beat)) return null;
  const qstamp = this._tstampToQstamp(
    beat, measure.startQ, measure.endQ, measure.timeSignature[1]);
  return this._bisectLeft(qstamps ?? this._chordPositionQstamps(), qstamp);
}

// A position as a template writes one: a chord position, or `<measureNumber>@<beat>`. Both
// forms are accepted wherever any of the three templates names a position -- chord positions
// are exact against the score they came from, measure and beat survive a different engraving.
// `qstamps` is for callers reading a template before the chord positions have been built.
ChScore.prototype._parseTemplatePosition = function (text, qstamps = null) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed.includes('@')) {
    const chordPosition = Number.parseInt(trimmed);
    return Number.isInteger(chordPosition) ? chordPosition : null;
  }
  const [measureNumber, beat] = this._splitMeasureBeat(trimmed);
  return this._measureBeatToChordPosition(measureNumber, beat, qstamps);
}

// A `<measureNumber>@<beat>` position split into its two halves. The measure number is the
// measure's own -- a sub-measure is never addressed directly, since the beat counts from the
// measure's start and runs on through however many sub-measures it is written in.
ChScore.prototype._splitMeasureBeat = function (text) {
  const [measureNumber, beat] = String(text ?? '').trim().split('@');
  return [measureNumber || null, Number.parseFloat(beat)];
}

// A template position as this score reads it, or null where it names a measure or chord
// position the score hasn't got. A chord position is exact against the score it came from. A
// `measure@beat` one is written against another engraving, which can set a syllable earlier or
// later, so one partway through a word sung on the lines named (or any, where none are) moves a
// syllable earlier or, failing that, later, to where every word sung there starts -- but never
// from or across a repeated section or ending's start, where a translation can split a word over
// the jump ("a-" before a first ending, "quí" in each). `syllableIndex` returns
// _templateSyllableIndex's answer, asked for only when snapping; without one nothing snaps (a
// lyric line break has its own rule, in _lyricLineBreaksForRun).
ChScore.prototype._resolveTemplatePosition = function (text, numChordPositions,
  { syllableIndex = null, lyricLineIds = null, qstamps = null } = {}) {
  const chordPosition = this._parseTemplatePosition(text, qstamps);
  if (chordPosition === null || chordPosition < 0 || chordPosition > numChordPositions) return null;
  // A range singing no lines (an introduction, ':none') has no words to keep whole
  if (!syllableIndex || lyricLineIds?.length === 0 || !String(text).includes('@')) return chordPosition;

  const { byChordPosition, byLine, jumps } = syllableIndex();
  const sungAt = (at) => {
    const sung = byChordPosition.get(at) ?? [];
    const named = sung.filter(syllable => lyricLineIds?.includes(syllable.lineId));
    return named.length > 0 ? named : sung;
  };
  const opensAll = (at) => sungAt(at).every(syllable => syllable.opensWord);
  if (opensAll(chordPosition) || jumps.has(chordPosition)) return chordPosition;
  const positions = byLine.get(sungAt(chordPosition).find(syllable => !syllable.opensWord).lineId);
  const index = positions.indexOf(chordPosition);
  return [positions[index - 1], positions[index + 1]].find(at => at !== undefined && opensAll(at)
    && ![...jumps].some(jump => jump > Math.min(at, chordPosition) && jump <= Math.max(at, chordPosition)))
    ?? chordPosition;
}

// Every syllable's chord position, line and whether it opens a word, and where each repeated
// section or ending starts, for _resolveTemplatePosition. Once the lyrics are annotated, only
// the tune's syllables: a part echoing the words can be partway through one where the tune
// starts a new one, and kept per document, since several template readers ask. Before (the
// parts template is read first), every staff's, placed through `byElementId`, with lines named
// by their row.
ChScore.prototype._templateSyllableIndex = function (byElementId = null) {
  const meiParsed = this._scoreData.meiParsed;
  const cache = this._templateSyllableIndexCache;
  if (!byElementId && cache?.meiParsed === meiParsed) return cache.index;

  const chordPositionOf = (element) => {
    if (element.hasAttribute('ch-chord-position')) return Number.parseInt(element.getAttribute('ch-chord-position'));
    const note = element.localName === 'chord' ? element.querySelector('note') : element;
    return byElementId?.[note?.getAttribute('xml:id')];
  };
  const jumps = new Set();
  for (const part of meiParsed.querySelectorAll('section section, ending')) {
    const first = part.querySelector('note, rest, chord');
    const chordPosition = first && chordPositionOf(first);
    if (Number.isInteger(chordPosition)) jumps.add(chordPosition);
  }
  const sung = byElementId
    ? Array.from(meiParsed.querySelectorAll('verse:not([ch-help-text]):has(syl:not(:empty))'),
      lyricElement => {
        const holder = lyricElement.closest('note, chord');
        return [holder && chordPositionOf(holder), lyricElement];
      })
    : [...this._melodyLyricElementIndex().byChordPosition]
      .flatMap(([chordPosition, lyricElements]) => lyricElements.map(lyricElement => [chordPosition, lyricElement]));
  const byChordPosition = new Map();
  const byLine = new Map();
  for (const [chordPosition, lyricElement] of sung) {
    if (!Number.isInteger(chordPosition)) continue;
    const lineId = lyricElement.getAttribute('ch-lyric-line-id')
      ?? `${lyricElement.closest('staff')?.getAttribute('n')}.${lyricElement.getAttribute('n')}`;
    if (!byChordPosition.has(chordPosition)) byChordPosition.set(chordPosition, []);
    const text = Array.from(lyricElement.querySelectorAll('syl'), syl => syl.textContent).join('').trim();
    byChordPosition.get(chordPosition).push({ lineId, opensWord: this._startsWord(lyricElement),
      isHold: this._patterns.holdDash.test(text) });
    if (!byLine.has(lineId)) byLine.set(lineId, []);
    byLine.get(lineId).push(chordPosition);
  }
  for (const positions of byLine.values()) positions.sort((a, b) => a - b);
  const index = { byChordPosition, byLine, jumps };
  if (!byElementId) this._templateSyllableIndexCache = { meiParsed, index };
  return index;
}

// Whether a stanza's range carries on over the gap from `from` up to `to` rather than opening
// another: where other verses sing a few lone syllables and the stanza's own lines only hold (a
// "—"), it is holding still, not skipping music. Not where nothing is sung, or a repeated
// section or ending starts, which is music of its own.
ChScore.prototype._continuesOverGap = function (from, to, lyricLineIds) {
  if (!this._scoreData || !lyricLineIds?.length || to - from > this._maxLoneSyllables) return false;
  const { byChordPosition, jumps } = this._templateSyllableIndex();
  if (jumps.has(to)) return false;
  for (let chordPosition = from; chordPosition < to; chordPosition++) {
    const syllables = byChordPosition.get(chordPosition) ?? [];
    if (jumps.has(chordPosition) || syllables.length === 0
      || syllables.some(syllable => !syllable.isHold && lyricLineIds.includes(syllable.lineId))) return false;
  }
  return true;
}

// The same position written back out. A position with no measure behind it falls back to its
// chord position, which is still readable against this score.
ChScore.prototype._writeTemplatePosition = function (chordPosition, form = 'chord-position') {
  if (form !== 'measure-beat') return String(chordPosition);
  return this._scoreData.chordPositions?.[chordPosition]?.measureBeat ?? String(chordPosition);
}

ChScore.prototype._chordPositionQstamps = function () {
  const chordPositions = this._scoreData.chordPositions ?? [];
  if (this._chordPositionQstampCache?.chordPositions !== chordPositions
    || this._chordPositionQstampCache.qstamps.length !== chordPositions.length) {
    this._chordPositionQstampCache = {
      chordPositions: chordPositions,
      qstamps: chordPositions.map(chordPositionInfo => chordPositionInfo.startQ),
    };
  }
  return this._chordPositionQstampCache.qstamps;
}

// Find the last item in an array that is less than or equal to the target value
// An optional key can be provided to find matches in a list of arrays
ChScore.prototype._binaryFind = function (arr, targetValue, { key = null, returnIndex = false, sort = false, findType = 'last-lte' }) {
  // Sort the array (if needed)
  if (sort) {
    if (key === null) {
      arr.sort((a, b) => a - b);
    } else {
      arr.sort((a, b) => a[key] - b[key]);
    }
  }

  // Do a binary search on the array to find the last value <= the target value
  let leftIndex = 0;
  let rightIndex = arr.length - 1;
  let targetIndex = -1;
  while (leftIndex <= rightIndex) {
    const midpointIndex = Math.floor((leftIndex + rightIndex) / 2);
    const midpointValue = key === null ? arr[midpointIndex] : arr[midpointIndex][key];

    // Last less than or equal
    if (findType === 'last-lte') {
      if (midpointValue <= targetValue) {
        targetIndex = midpointIndex;
        leftIndex = midpointIndex + 1;
      } else {
        rightIndex = midpointIndex - 1;
      }
    // First greater than or equal
    } else if (findType === 'first-gte') {
      if (midpointValue >= targetValue) {
        targetIndex = midpointIndex;
        rightIndex = midpointIndex - 1;
      } else {
        leftIndex = midpointIndex + 1;
      }
    }

  }

  // Return the matching index or value
  if (returnIndex) {
    return targetIndex;
  } else {
    return arr[targetIndex];
  }
}

// Based on Python bisect.bisect_left
ChScore.prototype._bisectLeft = function (arr, target) {
  let left = 0;
  let right = arr.length;
  while (left < right) {
    const mid = Math.floor((left + right) / 2);
    if (arr[mid] < target) {
      left = mid + 1;
    } else {
      right = mid;
    }
  }
  return left;
}

ChScore.prototype._getQpmAtTime = function (seconds, midiTempos) {
  const tempo = this._binaryFind(midiTempos, seconds, { key: 'time', findType: 'last-lte' });
  return tempo?.qpm ?? Number.parseInt(this._scoreData.meiParsed.querySelector('tempo').getAttribute('midi.bpm'));
}

ChScore.prototype._getMidiDuration = function (durationQ, quartersPerMinute) {
  const quartersPerSecond = quartersPerMinute / 60;
  return durationQ / quartersPerSecond;
}

// Wrapper function to prevent the given function from being called too frequently
// Adapted from https://levelup.gitconnected.com/debounce-in-javascript-improve-your-applications-performance-5b01855e086
ChScore.prototype._debounce = function (func, wait) {
  let timeout;
  return function executedFunction(...args) {
    const later = () => {
      clearTimeout(timeout);
      func(...args);
    };
    clearTimeout(timeout);
    timeout = setTimeout(later, wait);
  };
}

// Throttle
ChScore.prototype._throttleStatus = {}
ChScore.prototype._isThrottled = function (key, ms) {
  let keyIsThrottled;
  if (Object.hasOwn(this._throttleStatus, key) && this._throttleStatus[key] === true) {
    keyIsThrottled = true;
  } else {
    keyIsThrottled = false;
    this._throttleStatus[key] = true;
    setTimeout(() => {
      this._throttleStatus[key] = false;
    }, ms);
  }
  return keyIsThrottled;
}

// Add a CSS stylesheet to the document
ChScore.prototype._addStylesheet = function (stylesheetKey) {
  let stylesheet = this._stylesheets[stylesheetKey];
  if (!stylesheet) {
    if (this._supportsCssStylesheetApi) {
      stylesheet = new CSSStyleSheet();
      document.adoptedStyleSheets.push(stylesheet);
    } else {
      // For browsers that don't fully support the CSSStyleSheet API, such as Safari < 16.4.
      // See https://developer.mozilla.org/en-US/docs/Web/API/CSSStyleSheet#browser_compatibility
      stylesheet = document.createElement('style');
      stylesheet.appendChild(document.createTextNode(''));
      stylesheet.replaceSync = (newContent) => {
        stylesheet.textContent = newContent;
      }
      stylesheet.insertRule = (newContent) => {
        stylesheet.textContent += newContent;
      }
      document.head.appendChild(stylesheet);
    }
    this._stylesheets[stylesheetKey] = stylesheet;
  }
  return stylesheet;
}

// Remove CSS stylesheets (only those from the current ChScore instance)
ChScore.prototype._removeStylesheets = function () {
  if (!this._stylesheets) return;
  for (const stylesheet of Object.values(this._stylesheets)) {
    if (this._supportsCssStylesheetApi) {
      const adoptedStylesheetIndex = document.adoptedStyleSheets.indexOf(stylesheet);
      document.adoptedStyleSheets.splice(adoptedStylesheetIndex, 1);
    } else {
      stylesheet.remove();
    }
  }
}

// Get score elements at point
ChScore.prototype._getPointData = function (x, y) {
  const pointData = {
    systemId: null,
    subMeasureId: null,
    measureNumber: null,
    noteIds: [],
    partIds: [],
    lyricId: null,
    chordPosition: null,
    expandedChordPositions: [],
    staffNumber: null,
    sectionIds: [],
    lyricLineId: null,
  }
  let elements = [];
  try { // Avoid an error if the window loses focus
    elements = document.elementsFromPoint(x, y) ?? [];
  } finally {}
  for (const element of elements) {
    if (element === this._container) break;

    if (element.dataset.chChordPosition) {
      pointData.chordPosition = Number.parseInt(element.dataset.chChordPosition);
    }
    if (element.dataset.chExpandedChordPosition) {
      pointData.expandedChordPositions = element.dataset.chExpandedChordPosition.split(' ').map(ecp => Number.parseInt(ecp));
    }
    if (element.dataset.chSectionId) {
      pointData.sectionIds = element.dataset.chSectionId.split(' ');
    }
    if (element.dataset.chLyricLineId) {
      pointData.lyricLineId = element.dataset.chLyricLineId;
    }
    if (element.dataset.chStaffNumber) {
      pointData.staffNumber = Number.parseInt(element.dataset.chStaffNumber);
    }
    if (element.dataset.related || element.parentElement?.dataset?.related) {
      for (const relatedElementId of (element.dataset.related || element.parentElement.dataset.related).split(' ')) {
        const relatedElement = document.getElementById(relatedElementId);
        if (relatedElement.classList.contains('system')) {
          pointData.systemId = relatedElementId;
        } else if (relatedElement.classList.contains('measure')) {
          // The id names the <measure> the point landed in; the number names the measure it
          // belongs to, which is what a caller reads back to a singer
          pointData.subMeasureId = relatedElementId;
          pointData.measureNumber = this._measureOf(relatedElementId)?.measureNumber ?? null;
        } else if (relatedElement.classList.contains('staff')) {
          pointData.staffNumber = Number.parseInt(relatedElement.dataset.n);
        } else if (relatedElement.classList.contains('note')) {
          pointData.noteIds.push(relatedElementId);
          if (relatedElement.dataset.chPartId) {
            pointData.partIds = relatedElement.dataset.chPartId.split(' ');
          }
        } else if (relatedElement.classList.contains('verse')) {
          pointData.lyricId = relatedElementId;
        }
      }
    }
  }

  // Get sectionIds if not specified
  if (pointData.sectionIds.length === 0) {
    if (pointData.expandedChordPositions.length > 0 && this._scoreData.expandedChordPositions) {
      pointData.sectionIds = pointData.expandedChordPositions.map(ecp => this._scoreData.expandedChordPositions[ecp].sectionId);
    } else if (pointData.chordPosition && this._scoreData.chordPositions) {
      pointData.sectionIds = Object.keys(this._scoreData.chordPositions[pointData.chordPosition].expandedChordPositions ?? {});
    }
  }

  return pointData;
}


/********************** Other **********************/

// Make Chorister.js available to JavaScript module (chorister.mjs)
globalThis.ChScore = ChScore;
