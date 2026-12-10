// Neus — settings input guards: keyword advanced editor + BYOK budget (source-pinned)
//
// Two UI input paths bypassed the validation standard the restore path already enforces:
//
// 1. Keyword rules advanced editor (#kw-save): the per-rule validation loop dereferenced
//    r.pattern directly. A pasted {"watch":[null]} made the loop itself throw a TypeError
//    BEFORE setKwErr could run — the click died silently (no error text, no toast, modal
//    left open, nothing saved), while every other invalid shape got its designed message
//    ('watch rule: pattern required'). The guard now uses r?.pattern in both loops.
//
// 2. BYOK budget (#set-save): the settings form stored Number(...)||0 verbatim, while
//    validByok (restore) requires a finite, non-negative budget. -5 passed through and
//    made Summarizer's `dailyCount>=budget` permanently true (summaries stopped under the
//    false reason "budget reached"); '1e999' became Infinity, which is typeof 'number',
//    so the cap never fired at all — the spending limit silently opened. Out-of-contract
//    values now fall back to 0 (no summaries: the fail-closed end).
//
// Both handlers are inline DOM listeners (not extractable functions), so the tests pin
// the guard expressions in the source and evaluate the extracted expressions directly.

import { describe, it, expect } from 'vitest';
import { source } from './helpers/from-source.mjs';

const html = source();

describe('keyword advanced editor — null rule elements reach the designed error', () => {
  it('both validation loops guard the pattern dereference with r?.pattern', () => {
    expect(html.match(/!r\?\.pattern\|\|typeof r\.pattern!=='string'/g)).toHaveLength(2);
    expect(html).not.toContain("if(!r.pattern||typeof r.pattern!=='string')");
  });

  it('the extracted guard condition treats null as "pattern required", not a crash', () => {
    const marker = "setKwErr('watch rule: pattern required')";
    const at = html.indexOf(marker);
    const open = html.lastIndexOf('if(', at);
    const cond = html.slice(open + 3, html.indexOf(')', open));
    const guard = new Function('r', `return (${cond});`);
    expect(guard(null)).toBe(true);          // -> error branch (message shown)
    expect(guard(undefined)).toBe(true);
    expect(guard('abc')).toBe(true);         // primitive: no string pattern
    expect(guard({ pattern: 123 })).toBe(true);
    expect(guard({ pattern: 'rust' })).toBe(false); // valid rule passes
  });
});

describe('BYOK budget — settings save enforces the validByok contract', () => {
  it('the save handler reads the field once and coerces through the finite/non-negative guard', () => {
    expect(html).toContain("const budgetVal=Number($('#set-byok-budget').value);");
    expect(html).toContain('budget:Number.isFinite(budgetVal)&&budgetVal>=0?budgetVal:0');
    expect(html).not.toContain("budget:Number($('#set-byok-budget').value)||0");
  });

  it('the extracted coercion maps out-of-contract values to 0 and keeps valid ones', () => {
    const m = html.match(/Number\.isFinite\(budgetVal\)&&budgetVal>=0\?budgetVal:0/);
    expect(m).not.toBeNull();
    const coerce = new Function('budgetVal', `return (${m[0]});`);
    expect(coerce(-5)).toBe(0);        // was stored verbatim: summaries blocked under a false reason
    expect(coerce(Infinity)).toBe(0);  // was stored verbatim: the spending cap never fired
    expect(coerce(NaN)).toBe(0);
    expect(coerce(0)).toBe(0);         // deliberate "no summaries" stays expressible
    expect(coerce(100)).toBe(100);
    expect(coerce(2.5)).toBe(2.5);     // validByok accepts any finite >= 0
  });
});
