/**
 * FS-R33 / FS-D02: the ways a link can ask the new request form to start (`?start=`). Kept out
 * of the client component so the page (a server component) can read the list itself.
 */
export const START_WAYS = ['upload', 'template', 'new-template'] as const;
export type StartWay = (typeof START_WAYS)[number];
