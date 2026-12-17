import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import postcss from 'postcss';

const schedule = postcss.parse(readFileSync('src/schedule.css', 'utf8'));

describe('overdue and budget appearance', () => {
  it('uses steady orange on overdue schedule blocks, rail durations and Limbo durations', () => {
    const selectors = [
      '.paper-grid [data-overdue=true] .paper-block',
      '.rail-item[data-due=overdue] span+span',
      '.paper-limbo .paper-limbo-duration',
    ];
    for (const selector of selectors) {
      let orange = false;
      schedule.walkRules(rule => {
        if (!rule.selectors.includes(selector)) return;
        rule.walkDecls(decl => {
          if (/^(?:color|background(?:-color)?)$/.test(decl.prop) && decl.value.includes('var(--paper-now)')) orange = true;
          if (/^animation(?:-|$)/.test(decl.prop)) expect(decl.value).toBe('none');
        });
      });
      expect(orange, selector).toBe(true);
    }
  });

  it('keeps the separate budget warning pulse', () => {
    for (const selector of ['data-budget-title-pulse', 'data-budget-line-pulse', 'data-budget-block-pulse']) {
      let pulsing = false;
      schedule.walkRules(rule => {
        if (!rule.selector.includes(selector)) return;
        rule.walkDecls('animation', decl => {
          if (decl.value.includes('paper-budget-pulse') && decl.value.includes('infinite')) pulsing = true;
        });
      });
      expect(pulsing, selector).toBe(true);
    }
  });
});
