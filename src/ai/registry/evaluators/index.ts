/**
 * Evaluator factory for every model kind (living-ecosystem-engine task 2.3).
 * Pass `DEFAULT_FACTORIES` to `ModelRegistry` as `factories`.
 */
import type { ModelKind } from '../../contracts';
import type { EvaluatorFactory } from '../types';
import { calibrationFactory } from './calibration';
import { gmmFactory } from './gmm';
import { kmeansFactory } from './kmeans';
import { linearTsFactory } from './linearTS';
import { mlpFactory } from './mlp';
import { treesFactory } from './trees';

export const DEFAULT_FACTORIES: Readonly<Record<ModelKind, EvaluatorFactory>> = Object.freeze({
  gmm: gmmFactory,
  kmeans: kmeansFactory,
  trees: treesFactory,
  calibration: calibrationFactory,
  mlp: mlpFactory,
  'linear-ts': linearTsFactory,
});

export { PayloadShapeError } from './common';
export { maskedArgmax } from './mlp';
export { isLinearTs, type LinearTsEvaluator, type LinearTsPosterior, type UniformSource } from './linearTS';
