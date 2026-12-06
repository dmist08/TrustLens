import { describe, expect, it } from 'vitest';
import type { DetectedEntity } from '../../../frontend/src/types/api';
import {
  buildHighlightSegments,
  maskEntityText,
} from '../../../frontend/src/utils/entityHighlighter';

function makeEntity(
  partial: Partial<DetectedEntity> & Pick<DetectedEntity, 'id' | 'start' | 'end'>,
): DetectedEntity {
  return {
    type: 'EMAIL_ADDRESS',
    category: 'contact',
    label: 'Email',
    source: 'presidio',
    detector_score: 0.9,
    status: 'confirmed',
    sensitivity: 'moderate',
    redactable: true,
    placeholder: '[EMAIL_1]',
    validation: null,
    extracted_text: '',
    masked_value: '••••',
    ...partial,
  };
}

describe('buildHighlightSegments (UTF-16 offsets)', () => {
  it('handles empty entity list cleanly', () => {
    const text = 'Plain text without entities.';
    const res = buildHighlightSegments(text, []);
    expect(res.validEntities).toHaveLength(0);
    expect(res.invalidEntities).toHaveLength(0);
    expect(res.segments).toHaveLength(1);
    expect(res.segments[0]?.text).toBe(text);
    expect(res.segments[0]?.entities).toEqual([]);
  });

  it('handles multiple and repeated entity values independently by offset', () => {
    const text = 'Contact a@b.com or cc a@b.com today.';
    const first = text.indexOf('a@b.com');
    const second = text.lastIndexOf('a@b.com');
    const entities = [
      makeEntity({ id: 'e1', start: first, end: first + 7 }),
      makeEntity({ id: 'e2', start: second, end: second + 7 }),
    ];

    const res = buildHighlightSegments(text, entities);
    expect(res.validEntities).toHaveLength(2);
    expect(res.invalidEntities).toHaveLength(0);
    const highlighted = res.segments.filter((s) => s.entities.length > 0);
    expect(highlighted).toHaveLength(2);
    expect(highlighted[0]?.text).toBe('a@b.com');
    expect(highlighted[1]?.text).toBe('a@b.com');
    expect(highlighted[0]?.entities[0]?.id).toBe('e1');
    expect(highlighted[1]?.entities[0]?.id).toBe('e2');
  });

  it('partitions overlapping spans without duplicating text characters', () => {
    const text = 'Dr. Maya Raman called.';
    const entities = [
      makeEntity({
        id: 'full',
        type: 'PERSON',
        start: 4,
        end: 14,
      }),
      makeEntity({
        id: 'first',
        type: 'FIRST_NAME',
        start: 4,
        end: 8,
      }),
    ];

    const res = buildHighlightSegments(text, entities);
    const reconstructed = res.segments.map((s) => s.text).join('');
    expect(reconstructed).toBe(text);

    const overlapSeg = res.segments.find((s) => s.start === 4 && s.end === 8);
    expect(overlapSeg?.entities.map((e) => e.id)).toEqual(['full', 'first']);

    const remainderSeg = res.segments.find((s) => s.start === 8 && s.end === 14);
    expect(remainderSeg?.text).toBe(' Raman');
    expect(remainderSeg?.entities.map((e) => e.id)).toEqual(['full']);
  });

  it('handles Unicode, emoji surrogate pairs (2 UTF-16 units), and multiline text', () => {
    const text = 'Hi 👋!\nEmail: åsa@example.org\nID: 99';
    const emailStart = text.indexOf('åsa@example.org');
    const emailEnd = emailStart + 'åsa@example.org'.length;
    const entities = [
      makeEntity({ id: 'uni', start: emailStart, end: emailEnd }),
    ];

    const res = buildHighlightSegments(text, entities);
    expect(res.validEntities).toHaveLength(1);
    expect(res.invalidEntities).toHaveLength(0);
    expect(res.segments.map((s) => s.text).join('')).toBe(text);
    const emailSeg = res.segments.find((s) => s.entities.length === 1);
    expect(emailSeg?.text).toBe('åsa@example.org');
  });

  it('flags out-of-bounds, inverted, and surrogate-splitting offsets as invalid', () => {
    const text = 'Hi 👋 test'; // 👋 occupies UTF-16 indices 3..5
    const entities = [
      makeEntity({ id: 'neg', start: -1, end: 2 }),
      makeEntity({ id: 'over', start: 0, end: 999 }),
      makeEntity({ id: 'inv', start: 5, end: 5 }),
      makeEntity({ id: 'split', start: 4, end: 7 }), // splits surrogate pair at 3..5
    ];

    const res = buildHighlightSegments(text, entities);
    expect(res.validEntities).toHaveLength(0);
    expect(res.invalidEntities).toHaveLength(4);
    expect(res.segments).toHaveLength(1);
    expect(res.segments[0]?.text).toBe(text);
  });

  it('masks sensitive values cleanly', () => {
    expect(maskEntityText('123-45-6789')).toBe('12••••••89');
    expect(maskEntityText('ab')).toBe('••');
    expect(maskEntityText('')).toBe('••••');
  });
});
