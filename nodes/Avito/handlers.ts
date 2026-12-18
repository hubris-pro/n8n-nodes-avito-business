import type { OperationHandler } from '../shared/execute';
import type { ExtraProperties } from '../shared/properties';

/** Hand-written operations of the node, by catalog `custom` name or "resource.operation". */
export const HANDLERS: Record<string, OperationHandler> = {};

/** Parameters the hand-written operations add. */
export const EXTRA_PROPERTIES: ExtraProperties = {};
