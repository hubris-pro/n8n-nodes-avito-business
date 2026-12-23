import type { ICredentialTestRequest, ICredentialType, Icon, INodeProperties } from 'n8n-workflow';

export class AvitoOAuth2Api implements ICredentialType {
	name = 'avitoOAuth2Api';

	extends = ['oAuth2Api'];

	displayName = 'Avito OAuth2 API';

	icon: Icon = { light: 'file:../icons/avito.svg', dark: 'file:../icons/avito.svg' };

	documentationUrl = 'https://github.com/hubris-pro/n8n-nodes-avito-business#credentials';

	properties: INodeProperties[] = [
		{
			displayName:
				'Copy the Client ID and Client Secret from <a href="https://www.avito.ru/professionals/api" target="_blank">Avito → Integrations and API</a>. Use the keys of the main company account: Avito refuses many methods to employee keys.',
			name: 'notice',
			type: 'notice',
			default: '',
		},
		{
			displayName: 'Grant Type',
			name: 'grantType',
			type: 'hidden',
			default: 'clientCredentials',
		},
		{
			displayName: 'Access Token URL',
			name: 'accessTokenUrl',
			type: 'hidden',
			default: 'https://api.avito.ru/token',
		},
		{
			displayName: 'Scope',
			name: 'scope',
			type: 'hidden',
			default: '',
		},
		{
			displayName: 'Authentication',
			name: 'authentication',
			type: 'hidden',
			default: 'body',
		},
		{
			displayName: 'Send Additional Body Properties',
			name: 'sendAdditionalBodyProperties',
			type: 'hidden',
			default: false,
		},
		{
			// Avito answers 403, not 401, to an expired token. The credential test and the HTTP Request
			// node learn it from here; the Avito nodes also pass it for n8n versions without this field.
			displayName: 'Token Expired Status Code',
			name: 'tokenExpiredStatusCode',
			type: 'hidden',
			// Not a secret: the n8n linter asks for it because of the word "token" in the name.
			typeOptions: { password: true },
			default: 403,
		},
	];

	// Works for every account and names the account the keys belong to.
	test: ICredentialTestRequest = {
		request: {
			method: 'GET',
			baseURL: 'https://api.avito.ru',
			url: '/core/v1/accounts/self',
			json: true,
		},
	};
}
