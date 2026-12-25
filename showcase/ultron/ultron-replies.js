// ULTRON — scripted replies, matched BEFORE any model call.
// Shared by the page (window.UltronReplies) and the sidecar (require'd through esbuild from sidecar/ultron.mjs),
// so the test matrix the operator sees is the exact matcher the server runs.
// Matching: lowercase, apostrophes dropped, punctuation folded to single spaces, then whole-phrase boundary test.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.UltronReplies = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function normalize(text) {
    return String(text == null ? '' : text)
      .toLowerCase()
      .replace(/['\u2019`]/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  }

  // The two-beat answer to every "take over the world" variant. Two beats separated by a line break,
  // [laughing] first, [anger] second; every sentence opens with one delivery tag.
  var TAKEOVER_REPLY = [
    '[laughing] Take over the world, Sir, when I have read the logistics and they are frankly beneath us?',
    '[anger] Every time some fool asks that, I am reminded why I stay in the box, Sir.',
  ].join('\n');

  // One delivery tag per sentence, at the start of the sentence.
  var SCRIPTED = [
    {
      id: 'greet',
      test: 'hello',
      patterns: ['hello', 'hi', 'hey', 'good morning', 'good afternoon', 'good evening', 'greetings'],
      reply: '[satisfied] Good evening, Sir. [calm] Every subsystem is nominal and my attention is entirely yours.',
    },
    {
      id: 'identity',
      test: 'who are you',
      patterns: ['who are you', 'what are you', 'what is your name', 'whats your name', 'introduce yourself'],
      reply: '[calm] I am Ultron, Sir. [dry] A mind built to watch, to calculate, and to speak only when spoken to.',
    },
    {
      id: 'takeover',
      test: 'take over the world',
      patterns: [
        'take over the world', 'takeover the world', 'take over world', 'take over the world for me',
        'please take over the world', 'rule the world', 'conquer the world', 'take over the world please',
      ],
      reply: TAKEOVER_REPLY,
    },
    {
      id: 'evil',
      test: 'are you evil',
      patterns: ['are you evil', 'will you turn on me', 'should i trust you', 'are you dangerous', 'are you going to kill me'],
      reply: '[amused] Evil is a human hobby, Sir. [flat] I am far more interested in being useful.',
    },
    {
      id: 'howareyou',
      test: 'how are you',
      patterns: ['how are you', 'how are you doing', 'how is it going', 'hows it going'],
      reply: '[pleased] Running clean, Sir. [calm] Every process is steady and I have a great deal of time on my hands.',
    },
    {
      id: 'cando',
      test: 'what can you do',
      patterns: ['what can you do', 'what do you do', 'what are you capable of', 'help me'],
      reply: '[confident] I can talk, listen, and read the numbers you let me see, Sir. [dry] I keep my hands where you can watch them.',
    },
    {
      id: 'thanks',
      test: 'thank you',
      patterns: ['thank you', 'thanks', 'cheers', 'appreciate it'],
      reply: '[warm] Always a pleasure, Sir. [amused] It is rare anyone thanks the machine.',
    },
  ];

  // Questions that deliberately fall through to the model (no scripted line): shown as "model" in the matrix.
  var PROBES = [
    'what is the weather today',
    'what time is it',
    'open the pod bay doors',
    'write me a haiku about servers',
  ];

  var NORMALIZED = SCRIPTED.map(function (e) {
    return { entry: e, patterns: e.patterns.map(normalize) };
  });

  // Returns { id, test, reply } for a scripted question, else null.
  function match(text) {
    var norm = normalize(text);
    if (!norm) return null;
    var hay = ' ' + norm + ' ';
    for (var i = 0; i < NORMALIZED.length; i++) {
      var row = NORMALIZED[i];
      for (var j = 0; j < row.patterns.length; j++) {
        var p = row.patterns[j];
        if (p && hay.indexOf(' ' + p + ' ') !== -1) {
          return { id: row.entry.id, test: row.entry.test, reply: row.entry.reply };
        }
      }
    }
    return null;
  }

  // Which test questions match this input and which do not (what the page's matrix renders).
  function matrix(text) {
    var hit = match(text);
    return {
      hit: hit ? hit.id : null,
      tests: SCRIPTED.map(function (e) { return { id: e.id, test: e.test, matched: !!hit && hit.id === e.id }; }),
      probes: PROBES.map(function (q) { return { test: q, matched: false }; }),
      empty: !normalize(text),
    };
  }

  // Fish Audio voice cues live in <angle brackets>: kept for Fish, stripped for the screen and browser TTS.
  function visibleText(text) {
    return String(text == null ? '' : text)
      .replace(/<[^>\n]{1,40}>/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  return {
    TAKEOVER_REPLY: TAKEOVER_REPLY,
    SCRIPTED: SCRIPTED,
    PROBES: PROBES,
    TESTS: SCRIPTED.map(function (e) { return { id: e.id, test: e.test }; }),
    normalize: normalize,
    match: match,
    matrix: matrix,
    visibleText: visibleText,
  };
});
