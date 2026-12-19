"use strict";

const COLORS = ["amber", "blue", "green", "red", "purple"];
const PLACEMENTS = ["auto", "top", "bottom", "left", "right"];

const ANNOTATION_SOURCE =
  '<span class="va-annotation va-color-(' +
  COLORS.join("|") +
  ') va-place-(' +
  PLACEMENTS.join("|") +
  ')" data-va-note="([^"]*)"(?: data-va-id="([^"]*)")?( data-va-part="next")?>|</span>|<span\\b[^>]*>';

function annotationRegex() {
  return new RegExp(ANNOTATION_SOURCE, "g");
}

function escapeAttribute(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\r/g, "&#13;")
    .replace(/\n/g, "&#10;")
    .replace(/\|/g, "&#124;");
}

function decodeAttribute(value) {
  return String(value)
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#13;/g, "\r")
    .replace(/&#10;/g, "\n")
    .replace(/&#124;/g, "|")
    .replace(/&amp;/g, "&");
}

function buildAnnotation(text, note, color, placement = "auto", id = "", continuation = false) {
  if (!COLORS.includes(color)) throw new Error(`Unsupported color: ${color}`);
  if (!PLACEMENTS.includes(placement)) {
    throw new Error(`Unsupported placement: ${placement}`);
  }
  const idAttribute = id ? ` data-va-id="${escapeAttribute(id)}"` : "";
  const part = continuation ? ' data-va-part="next"' : "";
  return `<span class="va-annotation va-color-${color} va-place-${placement}" data-va-note="${escapeAttribute(note)}"${idAttribute}${part}>${text}</span>`;
}

// Pair the tags before grouping lines. A nested span closes before its parent.
function annotationParts(source) {
  const stack = [];
  const parts = [];
  for (const match of source.matchAll(annotationRegex())) {
    if (match[0] === "</span>") {
      const part = stack.pop();
      if (part) {
        part.contentEnd = match.index;
        part.end = match.index + match[0].length;
        part.text = source.slice(part.contentStart, part.contentEnd);
      }
    } else if (match[1]) {
      const part = {
        start: match.index,
        contentStart: match.index + match[0].length,
        color: match[1],
        placement: match[2],
        note: decodeAttribute(match[3]),
        id: decodeAttribute(match[4] || ""),
        continuation: Boolean(match[5])
      };
      stack.push(part);
      parts.push(part);
    } else {
      stack.push(null);
    }
  }
  return parts.filter((part) => part.end !== undefined);
}

// Replace just this group's wrappers, preserving inner annotations and line prefixes.
function replaceParts(annotation, render) {
  let result = "";
  let cursor = annotation.start;
  for (const part of annotation.parts) {
    result += annotation.full.slice(cursor - annotation.start, part.start - annotation.start);
    result += render(part);
    cursor = part.end;
  }
  return result;
}

function annotationGroups(source) {
  const groups = [];
  const byId = new Map();
  for (const part of annotationParts(source)) {
    const group = part.continuation && byId.get(part.id);
    if (group && group.end <= part.start) {
      group.parts.push(part);
      group.end = part.end;
    } else {
      const next = { ...part, parts: [part] };
      groups.push(next);
      if (part.id) byId.set(part.id, next);
    }
  }
  for (const group of groups) {
    group.full = source.slice(group.start, group.end);
    group.text = replaceParts(group, (part) => part.text);
  }
  return groups;
}

function findAnnotationAtOffset(source, offset) {
  return findAnnotationOverlappingRange(source, offset, offset);
}

function findAnnotationOverlappingRange(source, startOffset, endOffset) {
  let found = null;
  for (const group of annotationGroups(source)) {
    if (startOffset >= group.start && startOffset < group.end && endOffset <= group.end) {
      found = group;
    } else if (!found && startOffset < group.end && endOffset > group.start) {
      found = group;
    }
  }
  return found;
}

function findAnnotationByIdentity(source, identity) {
  let fallback = null;
  for (const annotation of annotationGroups(source)) {
    if (identity.id) {
      if (annotation.id === identity.id) return annotation;
      continue;
    }
    if (
      !fallback &&
      annotation.text.replace(/<\/?span\b[^>]*>/g, "") === identity.text &&
      annotation.note === identity.note &&
      annotation.color === identity.color
    ) {
      fallback = annotation;
    }
  }
  return fallback;
}

function distributeAnnotations(annotations) {
  const distributed = { top: [], bottom: [] };
  const ordered = [...annotations].sort(
    (a, b) =>
      Number(a.anchorRatio ?? 0.5) - Number(b.anchorRatio ?? 0.5) ||
      Number(a.start ?? 0) - Number(b.start ?? 0)
  );
  const unmeasuredAutomatic = ordered.filter(
    (annotation) =>
      annotation.placement !== "top" &&
      annotation.placement !== "left" &&
      annotation.placement !== "bottom" &&
      annotation.placement !== "right" &&
      annotation.preferredSide !== "top" &&
      annotation.preferredSide !== "bottom"
  );
  const topUnmeasuredCount = Math.ceil(unmeasuredAutomatic.length / 2);
  let unmeasuredIndex = 0;

  for (const annotation of ordered) {
    let side;
    if (annotation.placement === "top" || annotation.placement === "left") {
      side = "top";
    } else if (annotation.placement === "bottom" || annotation.placement === "right") {
      side = "bottom";
    } else if (annotation.preferredSide === "top" || annotation.preferredSide === "bottom") {
      side = annotation.preferredSide;
    } else {
      side = unmeasuredIndex < topUnmeasuredCount ? "top" : "bottom";
      unmeasuredIndex += 1;
    }
    distributed[side].push(annotation);
  }
  return distributed;
}

module.exports = {
  COLORS,
  PLACEMENTS,
  annotationRegex,
  buildAnnotation,
  decodeAttribute,
  distributeAnnotations,
  escapeAttribute,
  findAnnotationAtOffset,
  findAnnotationByIdentity,
  findAnnotationOverlappingRange
};
