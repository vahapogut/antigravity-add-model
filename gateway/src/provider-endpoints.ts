//校验，清洗并拼接AI模型服务商的接口地址 确定不同的服务商能合法拼接合理 合法的请求路径
export function providerUrl(value: string): URL { //一律基础安全校验与清洗
  const url = new URL(value);
    //检查必须是Http Https 请求头
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Provider URL must use HTTP(S) without embedded credentials');
  }
  url.hash = '';
  return url;
}
 
//拼接OpenAI 风格接口地址
export function openAIEndpoint(baseUrl: string, endpoint: 'models' | 'chat/completions'): string {
  const url = providerUrl(baseUrl);
  let path = url.pathname.replace(/\/+$/, '').replace(/\/(?:chat\/completions|models)$/, '');
  if (!/\/v\d+(?:beta)?(?:\/|$)/.test(path)) path += '/v1';
  url.pathname = `${path}/${endpoint}`;
  return url.toString();
}

//拼接worksAIBaseUrl 接口地址
export function workersAIBaseUrl(baseUrl: string): URL {
  const url = providerUrl(baseUrl);  //校验安全的url 字段
  const path = url.pathname.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  if (!/^\/client\/v4\/accounts\/[a-f0-9]{32}\/ai\/v1$/i.test(path)) {
    throw new Error('Set WORKERS_AI_BASE_URL to https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID/ai/v1 with your actual account ID.');
  }
  url.pathname = path;
  return url;
}
