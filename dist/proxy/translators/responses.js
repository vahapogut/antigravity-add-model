"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.toResponsesInput = toResponsesInput;
exports.mapGeminiToResponses = mapGeminiToResponses;
exports.mapResponsesToGemini = mapResponsesToGemini;
exports.mapResponsesChunkToGemini = mapResponsesChunkToGemini;
/** OpenAI Responses API translator, including Responses-only coding gateways. */
const openai_1 = require("./openai");
function textContent(content) {
    if (typeof content === 'string')
        return content;
    if (!Array.isArray(content))
        return '';
    return content.map((part) => (part.type === 'text' ? part.text : '')).join('');
}
function inputContent(content) {
    if (typeof content === 'string' || content == null)
        return content || '';
    const parts = [];
    for (const part of content) {
        if (part.type === 'text')
            parts.push({ type: 'input_text', text: part.text });
        else if (part.type === 'image_url')
            parts.push({ type: 'input_image', image_url: part.image_url.url });
    }
    return parts.length ? parts : '';
}
/** Convert Chat Completions messages into stateless Responses input items. */
function toResponsesInput(messages) {
    const system = [];
    const input = [];
    for (const message of messages) {
        if (message.role === 'system') {
            const text = textContent(message.content);
            if (text)
                system.push(text);
            continue;
        }
        if (message.role === 'tool') {
            input.push({
                type: 'function_call_output',
                call_id: message.tool_call_id || '',
                output: textContent(message.content),
            });
            continue;
        }
        if (message.role === 'assistant' && message.tool_calls?.length) {
            const text = textContent(message.content);
            if (text)
                input.push({ type: 'message', role: 'assistant', content: text });
            for (const call of message.tool_calls) {
                input.push({
                    type: 'function_call',
                    call_id: call.id,
                    name: call.function.name,
                    arguments: call.function.arguments,
                });
            }
            continue;
        }
        input.push({ type: 'message', role: message.role, content: inputContent(message.content) });
    }
    return { input, ...(system.length ? { instructions: system.join('\n') } : {}) };
}
function mapGeminiToResponses(geminiBody, modelName, stateKey = modelName) {
    const chat = (0, openai_1.mapGeminiToOpenAI)(geminiBody, modelName, stateKey);
    const { input, instructions } = toResponsesInput(chat.messages);
    const maxOutputTokens = chat.max_completion_tokens ?? chat.max_tokens;
    return {
        model: chat.model,
        input,
        // The Responses API stores responses unless told otherwise; Chat Completions does not.
        // The request already carries the whole history, so nothing needs to be stored.
        store: false,
        ...(instructions ? { instructions } : {}),
        ...(maxOutputTokens !== undefined ? { max_output_tokens: maxOutputTokens } : {}),
        ...(chat.tools?.length
            ? {
                tools: chat.tools.map((tool) => ({
                    type: 'function',
                    name: tool.function.name,
                    description: tool.function.description,
                    parameters: tool.function.parameters,
                })),
            }
            : {}),
    };
}
function responseText(item) {
    if (item?.type !== 'message' || !Array.isArray(item.content))
        return '';
    return item.content
        .filter((part) => part?.type === 'output_text' || part?.type === 'refusal')
        .map((part) => String(part.text || part.refusal || ''))
        .join('');
}
function responseReasoning(item) {
    if (item?.type !== 'reasoning')
        return '';
    const parts = [
        ...(Array.isArray(item.summary) ? item.summary : []),
        ...(Array.isArray(item.content) ? item.content : []),
    ];
    return parts
        .filter((part) => ['summary_text', 'reasoning_text', 'text'].includes(part?.type) || typeof part?.text === 'string')
        .map((part) => String(part.text || ''))
        .join('');
}
function asOpenAIResponse(response) {
    let content = '';
    let reasoning = '';
    const toolCalls = [];
    for (const item of Array.isArray(response?.output) ? response.output : []) {
        content += responseText(item);
        reasoning += responseReasoning(item);
        if (item?.type === 'function_call') {
            toolCalls.push({
                id: String(item.call_id || item.id || ''),
                type: 'function',
                function: {
                    name: String(item.name || 'unknown'),
                    arguments: typeof item.arguments === 'string' ? item.arguments : JSON.stringify(item.arguments || {}),
                },
            });
        }
    }
    if (!content && typeof response?.output_text === 'string')
        content = response.output_text;
    const usage = response?.usage || {};
    return {
        choices: [
            {
                message: {
                    content,
                    ...(reasoning ? { reasoning_content: reasoning } : {}),
                    ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
                },
                finish_reason: toolCalls.length ? 'tool_calls' : response?.status === 'incomplete' ? 'length' : 'stop',
            },
        ],
        usage: {
            prompt_tokens: Number(usage.input_tokens) || 0,
            completion_tokens: Number(usage.output_tokens) || 0,
            total_tokens: Number(usage.total_tokens) || 0,
        },
    };
}
function mapResponsesToGemini(response, stateKey, toolSchemas) {
    return (0, openai_1.mapOpenAIToGemini)(asOpenAIResponse(response), stateKey, toolSchemas);
}
/** Map one Responses SSE event through the existing, battle-tested OpenAI stream state. */
function mapResponsesChunkToGemini(event, stateKey, streamKey, toolSchemas) {
    const key = streamKey || stateKey;
    if (!event || typeof event.type !== 'string')
        return null;
    if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') {
        return (0, openai_1.mapOpenAIChunkToGemini)({ choices: [{ delta: { content: event.delta } }] }, stateKey, key, toolSchemas);
    }
    if (event.type === 'response.reasoning_summary_text.delta' && typeof event.delta === 'string') {
        return (0, openai_1.mapOpenAIChunkToGemini)({ choices: [{ delta: { reasoning_content: event.delta } }] }, stateKey, key, toolSchemas);
    }
    if (event.type === 'response.output_item.done' && event.item?.type === 'function_call') {
        return (0, openai_1.mapOpenAIChunkToGemini)({
            choices: [
                {
                    delta: {
                        tool_calls: [
                            {
                                index: Number.isSafeInteger(event.output_index) ? event.output_index : 0,
                                id: String(event.item.call_id || event.item.id || ''),
                                function: {
                                    name: String(event.item.name || 'unknown'),
                                    arguments: typeof event.item.arguments === 'string'
                                        ? event.item.arguments
                                        : JSON.stringify(event.item.arguments || {}),
                                },
                            },
                        ],
                    },
                },
            ],
        }, stateKey, key, toolSchemas);
    }
    if (event.type === 'response.completed' || event.type === 'response.incomplete') {
        return (0, openai_1.mapOpenAIChunkToGemini)({ choices: [{ delta: {}, finish_reason: event.type === 'response.incomplete' ? 'length' : 'stop' }] }, stateKey, key, toolSchemas);
    }
    if (event.type === 'response.failed' || event.type === 'error') {
        throw new Error('Responses API reported an error');
    }
    return null;
}
//# sourceMappingURL=responses.js.map