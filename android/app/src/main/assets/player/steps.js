// Slider with steps: a rail with a dot at every mark, and the marks' names below it (tap one
// to go there). Dresses up a plain <input type="range">; look: steps.css.

/**
 * @param marks [{ value, label? }] a dot each; those with a label also get their name below.
 * @param from  the value where the coloured part starts (default: the left end).
 * @returns a function that redraws it; call it after setting input.value from code.
 */
export function stepSlider(input, marks = [], { from } = {}) {
  const min = Number(input.min);
  const max = Number(input.max);
  const at = (value) => (value - min) / (max - min);

  const box = document.createElement('div');
  box.className = 'steps';
  input.replaceWith(box);
  const rail = document.createElement('div');
  rail.className = 'steps-rail';
  const dots = marks.map((mark) => {
    const dot = document.createElement('i');
    dot.style.left = `${at(mark.value) * 100}%`;
    rail.append(dot);
    return dot;
  });
  box.append(rail, input);

  const names = new Map();
  const labelled = marks.filter((mark) => mark.label);
  if (labelled.length > 0) {
    const row = document.createElement('div');
    row.className = 'steps-names';
    for (const mark of labelled) {
      const name = document.createElement('button');
      name.type = 'button';
      name.textContent = mark.label;
      const place = at(mark.value);
      name.className = place === 0 ? 'first' : place === 1 ? 'last' : '';
      name.style.left = `${place * 100}%`;
      name.addEventListener('click', () => {
        input.value = String(mark.value);
        input.dispatchEvent(new Event('input'));
        input.dispatchEvent(new Event('change'));
      });
      names.set(mark.value, name);
      row.append(name);
    }
    box.append(row);
  }

  function draw() {
    const value = Number(input.value);
    const start = from ?? min;
    const low = Math.min(start, value);
    const high = Math.max(start, value);
    box.style.setProperty('--from', String(at(low)));
    box.style.setProperty('--to', String(at(high)));
    marks.forEach((mark, i) => dots[i].classList.toggle('on', mark.value >= low && mark.value <= high));
    for (const [mark, name] of names) name.classList.toggle('on', mark === value);
  }
  input.addEventListener('input', draw);
  draw();
  return draw;
}
