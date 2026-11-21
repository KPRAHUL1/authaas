/**
 * Heading anchors: "Verify your domain" -> "verify-your-domain". Shared by the MDX heading
 * components and scripts/search-index.mjs, so search results link to the right heading.
 * @param {string} text
 * @returns {string}
 */
export const slugify = (text) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');

/**
 * Management API endpoint anchors: operationId "me.startStepUp" -> "start-step-up".
 * @param {string} operationId
 * @returns {string}
 */
export const operationAnchor = (operationId) =>
  operationId.replace(/^[^.]+\./, '').replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
