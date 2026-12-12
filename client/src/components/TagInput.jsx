import { useMemo, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { unaccent } from '../utils/format.js';

function clean(t) {
  return t.replace(/^#/, '').replace(/\s+/g, ' ').trim().slice(0, 40);
}

export default function TagInput({ value, onChange, suggestions = [], id }) {
  const [text, setText] = useState('');
  const [focused, setFocused] = useState(false);
  const inputRef = useRef(null);

  const add = (raw) => {
    const parts = String(raw).split(',').map(clean).filter(Boolean);
    if (!parts.length) return;
    const next = [...value];
    parts.forEach((p) => {
      if (!next.some((x) => x.toLowerCase() === p.toLowerCase())) next.push(p);
    });
    onChange(next);
    setText('');
  };

  const remove = (t) => onChange(value.filter((x) => x !== t));

  const filtered = useMemo(() => {
    const q = unaccent(text.trim());
    return suggestions
      .filter((s) => !value.some((v) => v.toLowerCase() === s.name.toLowerCase()))
      .filter((s) => !q || unaccent(s.name).includes(q))
      .slice(0, 8);
  }, [suggestions, value, text]);

  const onKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      if (text.trim()) {
        e.preventDefault();
        add(text);
      } else if (e.key === 'Enter') {
        e.preventDefault();
      }
    } else if (e.key === 'Backspace' && !text && value.length) {
      remove(value[value.length - 1]);
    }
  };

  return (
    <div className="tag-input-wrap">
      <div className={`tag-input${focused ? ' is-focused' : ''}`} onClick={() => inputRef.current?.focus()}>
        {value.map((t) => (
          <span key={t} className="tag tag--removable">
            #{t}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                remove(t);
              }}
              aria-label={`Bỏ tag ${t}`}
            >
              <Icon name="close" size={14} />
            </button>
          </span>
        ))}
        <input
          id={id}
          ref={inputRef}
          value={text}
          onChange={(e) => {
            const v = e.target.value;
            if (v.includes(',')) add(v);
            else setText(v);
          }}
          onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            if (text.trim()) add(text);
          }}
          placeholder={value.length ? '' : 'Nhập tag rồi Enter (vd: giá rẻ, sửa laptop)'}
          enterKeyHint="done"
          autoComplete="off"
        />
      </div>
      {filtered.length > 0 && (
        <div className="tag-suggest" aria-label="Gợi ý tag">
          {filtered.map((s) => (
            <button
              key={s.name}
              type="button"
              className="chip chip--sm"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => add(s.name)}
            >
              + {s.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
