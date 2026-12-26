import { FlipboardMode } from './flipboard/FlipboardMode.js';
import { WordOfTheDayMode } from './wordoftheday/WordOfTheDayMode.js';
import { WeightMode } from './weight/WeightMode.js';
import { RealTimeMode } from './realtime/RealTimeMode.js';

// Register modes here. Order determines the order shown in the mode picker.
export const MODES = [
  FlipboardMode,
  WordOfTheDayMode,
  WeightMode,
  RealTimeMode
];
