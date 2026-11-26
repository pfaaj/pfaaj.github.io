(() => {
  'use strict';

  const h = (tag, attrs = {}, ...kids) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (value !== false && value != null) node.setAttribute(key, value);
    }
    node.append(...kids.flat().filter(kid => kid != null && kid !== false));
    return node;
  };

  const mount = (name, build) => {
    document.querySelectorAll(`figure[data-viz="${name}"]`).forEach(figure => {
      const panel = h('div', { class: 'viz-panel' });
      figure.prepend(panel);
      build(panel);
    });
  };

  const chip = (text, kind, mark) =>
    h('span', { class: 'viz-chip', 'data-kind': kind },
      h('span', { class: 'viz-tok' }, text),
      mark && h('span', { class: 'viz-mark', 'aria-hidden': 'true' }, mark));

  const legend = entries =>
    h('p', { class: 'viz-legend' },
      entries.map(([kind, label]) => h('span', { class: 'viz-key', 'data-kind': kind }, label)));

  const pips = (count, kind) =>
    h('span', { class: 'viz-pips', 'data-kind': kind, 'aria-hidden': 'true' },
      Array.from({ length: count }, () => h('i')));

  const segmented = (label, options, onChange) => {
    const buttons = options.map(([value, text], index) =>
      h('button', {
        type: 'button', class: 'viz-btn', 'aria-pressed': String(index === 0),
        onclick: () => {
          buttons.forEach(button => button.setAttribute('aria-pressed', String(button === buttons[index])));
          onChange(value);
        },
      }, text));
    return h('div', { class: 'viz-seg', role: 'group', 'aria-label': label }, buttons);
  };

  let fieldId = 0;
  const slider = (label, { min, max, step, value }, format, onInput) => {
    const id = `viz-field-${++fieldId}`;
    const output = h('span', { class: 'viz-value' });
    const input = h('input', { type: 'range', id, min, max, step, value });
    const sync = () => {
      output.textContent = format(Number(input.value));
      input.setAttribute('aria-valuetext', output.textContent);
    };
    input.addEventListener('input', () => { sync(); onInput(Number(input.value)); });
    sync();
    return h('div', { class: 'viz-field' }, h('label', { for: id }, label, output), input);
  };

  const plural = (count, word, many = `${word}s`) => `${count} ${count === 1 ? word : many}`;
  const passes = count => plural(count, 'target pass', 'target passes');
  const percent = value => `${Math.round(value * 100)}%`;

  /* The sentence the target model would write, one token at a time. `hard` is how
     difficult each token is to guess: the drafter gets it right when its accuracy
     is above that value, and proposes `alt` otherwise. */
  const PROMPT = ['The', 'cat', 'sat', 'on'];
  const TARGET = [
    ['the', 'a', 0.03], ['mat', 'floor', 0.47], [',', '.', 0.78], ['and', 'then', 0.34],
    ['the', 'a', 0.09], ['dog', 'cat', 0.84], ['lay', 'sat', 0.59], ['down', 'there', 0.22],
    ['by', 'near', 0.41], ['the', 'a', 0.16], ['door', 'fire', 0.66], ['to', 'and', 0.28],
    ['wait', 'sleep', 0.91], ['for', 'his', 0.53], ['dinner', 'food', 0.72], ['.', '!', 0.97],
  ].map(([tok, alt, hard]) => ({ tok, alt, hard }));
  const TOTAL = TARGET.length;

  const draftStep = (pos, k, accuracy) => {
    const drafts = TARGET.slice(pos, pos + k).map(t =>
      t.hard < accuracy ? { text: t.tok, ok: true } : { text: t.alt, ok: false });
    const miss = drafts.findIndex(draft => !draft.ok);
    const accepted = miss < 0 ? drafts.length : miss;
    return { drafts, miss, accepted, bonus: TARGET[pos + accepted] };
  };

  const committedBy = step => [
    ...step.drafts.slice(0, step.accepted).map(draft => ({ text: draft.text, kind: 'ok' })),
    ...(step.bonus ? [{ text: step.bonus.tok, kind: 'bonus' }] : []),
  ];

  /* 1. The race */
  mount('race', panel => {
    const bursts = [];
    for (let pos = 0; pos < TOTAL;) {
      const tokens = committedBy(draftStep(pos, 3, 0.7));
      bursts.push(tokens);
      pos += tokens.length;
    }
    const lanes = [
      { name: 'Plain decoding', steps: TARGET.map(t => [{ text: t.tok, kind: 'bonus' }]) },
      { name: 'Speculative decoding', steps: bursts },
    ];
    let tick = 0;
    let timer = null;

    const lanesBox = h('div', { class: 'viz-lanes' });
    const status = h('p', { class: 'viz-status', 'aria-live': 'polite' });
    const play = h('button', { type: 'button', class: 'viz-btn', 'data-primary': '', onclick: () => start() }, 'Play');

    const render = () => {
      lanesBox.replaceChildren(...lanes.map(lane => {
        const used = Math.min(tick, lane.steps.length);
        const finished = used === lane.steps.length;
        const tape = h('div', { class: 'viz-tape' }, PROMPT.map(text => chip(text, 'ctx')));
        lane.steps.slice(0, used).forEach((tokens, index) => {
          tokens.forEach(token => {
            const node = chip(token.text, token.kind);
            if (index === tick - 1) node.classList.add('is-new');
            tape.append(node);
          });
        });
        return h('div', { class: 'viz-lane' },
          h('p', { class: 'viz-lane-head' },
            h('strong', {}, lane.name),
            h('span', {}, `${passes(used)}${finished ? ', done' : ''}`)),
          tape,
          pips(used, 'bonus'));
      }));
      if (tick === 0) status.textContent = 'Each tick is one pass through the target model, which is the expensive part.';
      else if (tick < TOTAL) status.textContent = 'Plain decoding buys one token per pass. Speculation buys a burst: the drafts that were right, plus one from the target.';
      else status.textContent = `Same ${TOTAL} tokens. Plain decoding needed ${TOTAL} target passes; speculative decoding needed ${bursts.length}.`;
      play.textContent = tick === 0 ? 'Play' : tick < TOTAL ? 'Playing…' : 'Replay';
      play.disabled = timer !== null;
    };

    const start = () => {
      tick = 0;
      timer = setInterval(() => {
        tick += 1;
        if (tick >= TOTAL) { clearInterval(timer); timer = null; }
        render();
      }, 480);
      render();
    };

    panel.append(lanesBox, status,
      h('div', { class: 'viz-controls' }, play),
      legend([['ctx', 'prompt'], ['ok', 'draft kept'], ['bonus', "target's own token"]]));
    render();
  });

  /* 2. The decode loop */
  mount('decode-loop', panel => {
    let k = 3;
    let accuracy = 0.7;
    let state;
    let timer = null;

    const tape = h('div', { class: 'viz-tape' });
    const status = h('p', { class: 'viz-status', 'aria-live': 'polite' });
    const meters = h('div', { class: 'viz-meters' });
    const stats = h('p', { class: 'viz-stats' });
    const next = h('button', { type: 'button', class: 'viz-btn', 'data-primary': '', onclick: () => { stop(); advance(); } });
    const play = h('button', { type: 'button', class: 'viz-btn', onclick: () => (timer ? stop() : start()) });
    const reset = h('button', { type: 'button', class: 'viz-btn', onclick: () => restart() }, 'Reset');

    const restart = () => {
      stop();
      state = { phase: 'idle', committed: [], fresh: 0, step: null, passes: 0, drafted: 0, kept: 0, message: '' };
      state.message = 'The prompt is processed. Plain decoding would now spend one target pass per token. Let the drafter guess ahead instead.';
      render();
    };

    const advance = () => {
      const s = state;
      if (s.phase === 'idle') {
        s.step = draftStep(s.committed.length, k, accuracy);
        s.drafted += s.step.drafts.length;
        s.fresh = 0;
        s.phase = 'draft';
        s.message = `The drafter guesses ${plural(s.step.drafts.length, 'token')} ahead. This is cheap, and nothing is committed yet.`;
      } else if (s.phase === 'draft') {
        const { drafts, miss, accepted } = s.step;
        s.passes += 1;
        s.kept += accepted;
        s.phase = 'verify';
        const checked = `One target pass checks ${drafts.length === 1 ? 'the draft' : `all ${drafts.length} drafts at once`}`;
        if (miss < 0) {
          s.message = `${checked}: every one is what the target would have written.${s.step.bonus ? ' The same pass also gives us the token after them: the bonus token.' : ''}`;
        } else {
          const flushed = drafts.length - miss - 1;
          const token = `“${drafts[miss].text}”`;
          const wrong = 'not what the target would have written';
          const verdict = accepted > 0
            ? `the first ${accepted === 1 ? 'one is' : `${accepted} are`} kept, but ${token} is ${wrong}${flushed ? '. Everything after it is flushed, since it was guessed on top of a wrong token' : ''}`
            : drafts.length === 1
              ? `${token} is ${wrong}, so it is not kept`
              : `the very first one, ${token}, is ${wrong}, so none are kept${flushed ? ': the rest were guessed on top of a wrong token' : ''}`;
          s.message = `${checked}: ${verdict}. The target supplies a correction token at that position.`;
        }
      } else if (s.phase === 'verify') {
        const tokens = committedBy(s.step);
        s.committed.push(...tokens);
        s.fresh = tokens.length;
        s.step = null;
        const done = s.committed.length === TOTAL;
        s.phase = done ? 'done' : 'idle';
        s.message = `Committed ${plural(tokens.length, 'token')} for one target pass. Plain decoding would have needed ${tokens.length}.`;
        if (done) {
          s.message = s.passes === TOTAL
            ? `Done. Every first draft was wrong, so each pass committed only the target's own token: ${TOTAL} target passes, the same as plain decoding, plus ${s.drafted} wasted drafts. This is how speculation ends up slower than no speculation.`
            : `Done: ${TOTAL} tokens in ${s.passes} target passes instead of ${TOTAL}, at the price of ${s.drafted} cheap drafts.`;
        }
      }
      if (state.phase === 'done') stop();
      render();
    };

    const start = () => {
      if (state.phase === 'done') restart();
      timer = setInterval(advance, 1300);
      advance();
    };
    const stop = () => {
      if (timer) { clearInterval(timer); timer = null; render(); }
    };

    const render = () => {
      const s = state;
      const chips = [
        ...PROMPT.map(text => chip(text, 'ctx')),
        ...s.committed.map((token, index) => {
          const node = chip(token.text, token.kind);
          if (index >= s.committed.length - s.fresh) node.classList.add('is-new');
          return node;
        }),
      ];
      if (s.step) {
        s.step.drafts.forEach((draft, index) => {
          let node;
          if (s.phase === 'draft') node = chip(draft.text, 'draft');
          else if (s.step.miss < 0 || index < s.step.miss) node = chip(draft.text, 'ok', '✓');
          else if (index === s.step.miss) node = chip(draft.text, 'bad', '✗');
          else node = chip(draft.text, 'flushed');
          if (s.phase === 'draft') node.classList.add('is-new');
          chips.push(node);
        });
      }
      tape.replaceChildren(...chips);
      status.textContent = s.message;

      const count = s.committed.length;
      meters.replaceChildren(
        h('span', {}, 'Speculative'), pips(s.passes, 'bonus'), h('span', {}, passes(s.passes)),
        h('span', {}, 'Plain'), pips(count, 'ctx'), h('span', {}, passes(count)));
      stats.textContent = `${count} of ${TOTAL} tokens written · ${s.kept} of ${s.drafted} drafts kept`;

      next.textContent = { idle: 'Draft →', draft: 'Verify →', verify: 'Commit →', done: 'Done' }[s.phase];
      next.disabled = s.phase === 'done';
      play.textContent = timer ? 'Pause' : s.phase === 'done' ? 'Play again' : 'Play';
    };

    panel.append(tape, status, meters, stats,
      h('div', { class: 'viz-controls' }, next, play, reset),
      h('div', { class: 'viz-fields' },
        slider('Draft length', { min: 1, max: 6, step: 1, value: k }, value => plural(value, 'token'), value => { k = value; restart(); }),
        slider('Draft quality (illustrative)', { min: 0, max: 1, step: 0.05, value: accuracy }, percent, value => { accuracy = value; restart(); })),
      legend([['ctx', 'prompt'], ['draft', 'draft'], ['ok', 'draft kept'], ['bad', 'draft rejected'], ['bonus', "target's own token"]]));
    restart();
  });

  /* 3. CPU and LLM, side by side */
  mount('cpu-llm', panel => {
    const stages = [
      {
        name: 'Predict',
        cpu: 'The branch predictor guesses which way the “if” will go.',
        llm: 'The drafter guesses what the next token will be.',
        note: 'Both predictors are intended to be cheaper than the work they help avoid. Their accuracy depends on the workload.',
      },
      {
        name: 'Speculate',
        cpu: 'The pipeline keeps executing down the guessed path.',
        llm: 'The drafter keeps going, k tokens ahead.',
        note: 'Work gets done before the guess is resolved. The CPU has not committed the speculative architectural state, and the LLM has not output the draft tokens.',
      },
      {
        name: 'Resolve',
        cpu: 'The branch condition is computed: the real direction is known.',
        llm: 'One pass of the target model checks every draft at once.',
        note: 'The exact machinery has the last word. The predictor never decides anything on its own.',
      },
      {
        name: 'Commit or flush',
        right: {
          name: 'Commit',
          cpu: 'The speculative work becomes real state.',
          llm: 'The drafts are committed, plus one bonus token.',
          note: 'The guess was right, so the speculative work can be committed.',
        },
        wrong: {
          name: 'Flush',
          cpu: 'The pipeline is flushed and restarts on the correct path.',
          llm: 'Everything from the first rejected draft is discarded; the target writes that token itself.',
          note: 'The CPU follows the resolved branch. Exact speculative sampling preserves the LLM output distribution.',
        },
      },
    ];
    let selected = 0;
    let outcome = 'right';

    const rows = h('div', { class: 'viz-map' });
    const status = h('p', { class: 'viz-status', 'aria-live': 'polite' });

    const render = () => {
      const buttons = stages.map((stage, index) => {
        const text = stage[outcome] || stage;
        return h('button', {
          type: 'button', class: 'viz-map-row', 'aria-pressed': String(index === selected),
          'data-outcome': stage[outcome] ? outcome : null,
          onclick: () => select(index), onmouseenter: () => select(index), onfocus: () => select(index),
        },
          h('span', { class: 'viz-map-name' }, `${index + 1}. ${text.name || stage.name}`),
          h('span', {}, text.cpu),
          h('span', {}, text.llm));
      });
      rows.replaceChildren(
        h('div', { class: 'viz-map-head', 'aria-hidden': 'true' }, h('span'), h('span', {}, 'CPU'), h('span', {}, 'LLM')),
        ...buttons);
      describe();
    };
    const describe = () => {
      rows.querySelectorAll('.viz-map-row').forEach((button, at) => button.setAttribute('aria-pressed', String(at === selected)));
      status.textContent = (stages[selected][outcome] || stages[selected]).note;
    };
    const select = index => {
      selected = index;
      describe();
    };

    panel.append(
      h('div', { class: 'viz-controls' },
        segmented('Outcome of the guess', [['right', 'Guess was right'], ['wrong', 'Guess was wrong']], value => {
          outcome = value;
          selected = stages.length - 1;
          render();
        })),
      rows, status);
    render();
  });

  /* Shared rendering primitives for page-specific visualization scripts. */
  window.speculativeViz = Object.freeze({ h, mount, segmented, slider, plural, percent });

})();
