import { describe, expect, it } from 'vitest';
import pkg from '../package.json';

describe('package', () => {
	it('registers one regular node, as n8n verification requires; the rest are triggers', () => {
		const regular = pkg.n8n.nodes.filter((path) => !/Trigger\.node\.js$/.test(path));

		expect(regular).toEqual(['dist/nodes/Avito/Avito.node.js']);
	});

	it('has no runtime dependencies, as n8n verification requires', () => {
		expect((pkg as { dependencies?: object }).dependencies ?? {}).toEqual({});
	});
});
