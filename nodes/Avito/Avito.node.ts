import type {
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';
import catalogJson from '../shared/catalog/avito.json';
import type { Catalog } from '../shared/catalog/types';
import { executeCatalog } from '../shared/execute';
import { catalogProperties } from '../shared/properties';
import { PACKAGE_SUMMARY } from '../shared/summary';
import { EXTRA_PROPERTIES, HANDLERS } from './handlers';

const catalog = catalogJson as unknown as Catalog;

export class Avito implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Avito',
		name: 'avito',
		icon: { light: 'file:../../icons/avito.svg', dark: 'file:../../icons/avito.svg' },
		group: ['transform'],
		version: [1],
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: PACKAGE_SUMMARY,
		defaults: { name: 'Avito' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		credentials: [{ name: 'avitoOAuth2Api', required: true }],
		properties: catalogProperties(catalog, EXTRA_PROPERTIES),
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		return await executeCatalog(this, catalog, HANDLERS);
	}
}
