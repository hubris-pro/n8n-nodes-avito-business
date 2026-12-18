import type {
	IAuthenticateGeneric,
	ICredentialDataDecryptedObject,
	ICredentialTestRequest,
	ICredentialType,
	IDataObject,
	IHttpRequestHelper,
	Icon,
	INodeProperties,
} from 'n8n-workflow';
import { fetchToken } from '../nodes/shared/token';

export class AvitoApi implements ICredentialType {
	name = 'avitoApi';

	displayName = 'Avito API';

	icon: Icon = { light: 'file:../icons/avito.svg', dark: 'file:../icons/avito.svg' };

	documentationUrl = 'https://github.com/hubris-pro/n8n-nodes-avito-business#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'Access Token',
			name: 'accessToken',
			type: 'hidden',
			typeOptions: { expirable: true, password: true },
			default: '',
		},
		{
			// Written by preAuthentication; newer n8n versions read it to tell a live token from an
			// expired one when Avito answers 403.
			displayName: 'Access Token Expires At',
			name: 'n8n_expires_at',
			type: 'hidden',
			default: '',
		},
		{
			displayName: 'Client ID',
			name: 'clientId',
			type: 'string',
			required: true,
			default: '',
			description:
				'Avito → Integrations and API (avito.ru/professionals/api): the Client ID of the account. Use the key of the main company account: Avito refuses many methods to employee keys.',
		},
		{
			displayName: 'Client Secret',
			name: 'clientSecret',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description:
				'Avito → Integrations and API (avito.ru/professionals/api): the Client Secret of the account. The node gets access tokens with it and renews them every 24 hours.',
		},
	];

	async preAuthentication(
		this: IHttpRequestHelper,
		credentials: ICredentialDataDecryptedObject,
	): Promise<IDataObject> {
		const token = await fetchToken(
			async (options) => await this.helpers.httpRequest(options),
			credentials.clientId as string,
			credentials.clientSecret as string,
		);
		return { accessToken: token.accessToken, n8n_expires_at: String(token.expiresAt) };
	}

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.accessToken}}',
			},
		},
	};

	// Works for every account and names the account the keys belong to.
	test: ICredentialTestRequest = {
		request: {
			method: 'GET',
			baseURL: 'https://api.avito.ru',
			url: '/core/v1/accounts/self',
			json: true,
		},
		rules: [
			{
				type: 'responseCode',
				properties: {
					value: 403,
					message:
						'Avito refused the access token. Check the Client ID and Client Secret: Avito → Integrations and API (avito.ru/professionals/api).',
				},
			},
		],
	};
}
