import type { DetectedEntity } from '../types/api';

export interface HighlightSegment {
  key: string;
  start: number;
  end: number;
  text: string;
  entities: DetectedEntity[];
}

export interface HighlightBuildResult {
  segments: HighlightSegment[];
  validEntities: DetectedEntity[];
  invalidEntities: DetectedEntity[];
}

function isHighSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xd800 && codeUnit <= 0xdbff;
}

function isLowSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xdc00 && codeUnit <= 0xdfff;
}

export function isValidUtf16Boundary(text: string, index: number): boolean {
  if (!Number.isInteger(index) || index < 0 || index > text.length) {
    return false;
  }
  if (index === 0 || index === text.length) {
    return true;
  }
  const prev = text.charCodeAt(index - 1);
  const curr = text.charCodeAt(index);
  return !(isHighSurrogate(prev) && isLowSurrogate(curr));
}

export function partitionEntitiesByValidity(
  text: string,
  entities: DetectedEntity[],
): { validEntities: DetectedEntity[]; invalidEntities: DetectedEntity[] } {
  const validEntities: DetectedEntity[] = [];
  const invalidEntities: DetectedEntity[] = [];

  for (const entity of entities) {
    const validIntegers =
      Number.isInteger(entity.start) && Number.isInteger(entity.end);
    const validBounds =
      validIntegers &&
      entity.start >= 0 &&
      entity.end <= text.length &&
      entity.start < entity.end;
    const validSurrogates =
      validBounds &&
      isValidUtf16Boundary(text, entity.start) &&
      isValidUtf16Boundary(text, entity.end);

    if (validSurrogates) {
      validEntities.push(entity);
    } else {
      invalidEntities.push(entity);
    }
  }

  return { validEntities, invalidEntities };
}

export function buildHighlightSegments(
  text: string,
  entities: DetectedEntity[],
): HighlightBuildResult {
  if (!text) {
    return {
      segments: [],
      validEntities: [],
      invalidEntities: entities.length > 0 ? [...entities] : [],
    };
  }

  const { validEntities, invalidEntities } = partitionEntitiesByValidity(
    text,
    entities,
  );

  if (validEntities.length === 0) {
    return {
      segments: [
        {
          key: `0-${text.length}`,
          start: 0,
          end: text.length,
          text,
          entities: [],
        },
      ],
      validEntities: [],
      invalidEntities,
    };
  }

  const boundaries = new Set<number>([0, text.length]);
  for (const entity of validEntities) {
    boundaries.add(entity.start);
    boundaries.add(entity.end);
  }

  const sortedBounds = Array.from(boundaries).sort((a, b) => a - b);
  const segments: HighlightSegment[] = [];

  for (let i = 0; i < sortedBounds.length - 1; i++) {
    const segStart = sortedBounds[i]!;
    const segEnd = sortedBounds[i + 1]!;
    if (segStart >= segEnd) continue;

    const active = validEntities.filter(
      (entity) => entity.start <= segStart && entity.end >= segEnd,
    );

    segments.push({
      key: `${segStart}-${segEnd}`,
      start: segStart,
      end: segEnd,
      text: text.slice(segStart, segEnd),
      entities: active,
    });
  }

  return { segments, validEntities, invalidEntities };
}

export interface CategoryVisualStyle {
  label: string;
  badgeClass: string;
  highlightClass: string;
}

export function formatEntityTypeLabel(typeOrCategory: string): string {
  return typeOrCategory.trim().replace(/[_-]+/g, ' ').toUpperCase();
}

export function getEntityVisualStyle(entity: {
  type: string;
  sensitivity?: string;
  status?: string;
}): CategoryVisualStyle {
  const label = formatEntityTypeLabel(entity.type);
  const sens = entity.sensitivity?.toLowerCase();
  const status = entity.status?.toLowerCase();

  if (status === 'reference' || status === 'masked') {
    return {
      label,
      badgeClass: 'bg-secondary-lt text-secondary border',
      highlightClass: 'tl-hl-info',
    };
  }

  if (sens === 'high') {
    return {
      label,
      badgeClass: 'tl-badge-high-lt',
      highlightClass: 'tl-hl-high',
    };
  }

  if (sens === 'moderate') {
    return {
      label,
      badgeClass: 'tl-badge-medium-lt',
      highlightClass: 'tl-hl-medium',
    };
  }

  return {
    label,
    badgeClass: 'bg-azure-lt text-azure border border-azure',
    highlightClass: 'tl-hl-info',
  };
}

export function getEntityStatusBadge(status: string): {
  label: string;
  className: string;
} {
  switch (status.toLowerCase()) {
    case 'confirmed':
      return { label: 'Confirmed', className: 'tl-badge-low-lt' };
    case 'uncertain':
      return { label: 'Uncertain', className: 'tl-badge-medium-lt' };
    case 'masked':
      return { label: 'Already Masked', className: 'bg-secondary-lt text-secondary border' };
    case 'reference':
      return { label: 'Field Reference', className: 'bg-azure-lt text-azure border' };
    default:
      return { label: status, className: 'bg-secondary-lt text-secondary border' };
  }
}

export function maskEntityText(value: string): string {
  if (!value) return '••••';
  const chars = Array.from(value);
  if (chars.length <= 2) return '••';
  if (chars.length <= 5) return `${chars[0]}${'•'.repeat(chars.length - 1)}`;
  return `${chars.slice(0, 2).join('')}${'•'.repeat(Math.min(6, chars.length - 4))}${chars.slice(-2).join('')}`;
}
