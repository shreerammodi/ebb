/**
 * Motion's DOM feature set, including drag and layout animations.
 *
 * Its own module so the dynamic import in MotionRoot names one export: importing
 * motion/react itself would put the whole library in the chunk.
 */
export { domMax as default } from "motion/react";
