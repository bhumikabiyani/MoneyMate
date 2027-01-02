// Custom category emoji, the space switcher's row and the swipe row.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { categoryIcons, customCategoryIcon } from '../src/utils/categoryIcons.ts';
import { spaceSwitcherLayout } from '../src/screens/spaces/spaceSwitcher.ts';

describe('custom category emoji', () => {
  test('accepts one emoji of any common kind', () => {
    for (const emoji of ['🍕', '🏝️', '✈️', '☕', '⚽', '❤️', '👍🏽', '🧑🏾‍💻', '👨‍👩‍👧‍👦', '🏳️‍🌈', '🇮🇳', '1️⃣', '#️⃣',
      '🏴󠁧󠁢󠁳󠁣󠁴󠁿', '©️', '⌚', '⭐', '🫶', ...categoryIcons]) {
      assert.equal(customCategoryIcon(emoji), emoji, emoji);
    }
    assert.equal(customCategoryIcon('  🍕 '), '🍕');
  });

  test('refuses text, several emoji and anything too long to save', () => {
    for (const text of ['', '  ', 'a', 'Food', '1', '#', '🍕🍔', '🍕 🍔', '🍕a', 'a🍕', '🇮', '🇮🇳🇮🇳', '🏽', ':)', '‍', '️',
      ['👨‍👩‍👧‍👦', '👨‍👩‍👧‍👦', '👨‍👩‍👧‍👦'].join('\u200D')]) { // 23 characters: over the limit
      assert.equal(customCategoryIcon(text), null, JSON.stringify(text));
    }
  });

  test('what it accepts fits the database limit of 16 characters', () => {
    for (const emoji of ['👨‍👩‍👧‍👦', '🏴󠁧󠁢󠁳󠁣󠁴󠁿', '🧑🏾‍💻']) assert.ok([...customCategoryIcon(emoji)].length <= 16);
  });
});

describe('space switcher row', () => {
  const space = (id, is_archived = false) => ({ id, name: id, is_archived });
  const spaces = [space('Personal'), space('Gokarna'), space('Old trip', true), space('Our Pot'), space('Flat 2024', true)];

  test('shows All spaces and active spaces, with archived ones behind one chip', () => {
    const layout = spaceSwitcherLayout(spaces, null);
    assert.deepEqual(layout.chips.map((chip) => chip.label), ['All spaces', 'Personal', 'Gokarna', 'Our Pot']);
    assert.deepEqual(layout.archived.map((s) => s.id), ['Old trip', 'Flat 2024']);
    assert.equal(layout.archivedLabel, 'Archived · 2');
  });

  test('keeps the archived space being viewed in the row, next to All spaces', () => {
    const layout = spaceSwitcherLayout(spaces, 'Flat 2024');
    assert.deepEqual(layout.chips.map((chip) => chip.label), ['All spaces', 'Flat 2024 · Archived', 'Personal', 'Gokarna', 'Our Pot']);
    assert.deepEqual(layout.chips[1], { id: 'Flat 2024', label: 'Flat 2024 · Archived', archived: true });
    assert.equal(layout.archived.length, 2, 'it is still listed in the sheet');
  });

  test('has no archived chip when nothing is archived', () => {
    const layout = spaceSwitcherLayout(spaces.filter((s) => !s.is_archived), 'Gokarna');
    assert.equal(layout.archivedLabel, null);
    assert.deepEqual(layout.archived, []);
    assert.equal(layout.chips.length, 4);
  });
});

describe('swipe row', () => {
  // Android paints nothing in a view that had a border, lost it and now clips to rounded
  // corners. Saving from the Inbox did that to every card. Node can't draw it, so this only
  // guards the two things that prevent it.
  const source = readFileSync(new URL('../src/components/ui/SwipeRow.tsx', import.meta.url), 'utf8');

  test('a row disabled while saving keeps its views', () => {
    assert.match(source, /if \(!actions\.length\) return child;/);
    assert.doesNotMatch(source, /if \(!enabled\) return/);
  });

  test('a plain row is never reused as the clipping view', () => {
    assert.match(source, /return <View key="swipe" style=\{\{ borderRadius: radius, overflow: 'hidden' \}\}>/);
  });
});
