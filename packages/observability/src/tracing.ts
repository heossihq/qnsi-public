import type { Attributes, Span, SpanKind, SpanOptions } from "@opentelemetry/api";
import { context, propagation, SpanStatusCode, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import {
	CompositePropagator,
	W3CBaggagePropagator,
	W3CTraceContextPropagator,
} from "@opentelemetry/core";
import type { SpanExporter, SpanProcessor } from "@opentelemetry/sdk-trace";
import { BatchSpanProcessor, ConsoleSpanExporter, TracerProvider } from "@opentelemetry/sdk-trace";

import { createTelemetryResource, type TelemetryResourceOptions } from "./resource.js";

export interface TracingOptions extends TelemetryResourceOptions {
	readonly exporter?: SpanExporter;
	readonly processor?: SpanProcessor;
	readonly autoShutdown?: boolean;
}

/** Configure the low-level OTel 3 tracing SDK and its Node.js context boundary. */
export function configureNodeTracing(options: TracingOptions): TracerProvider {
	const spanProcessor =
		options.processor ??
		new BatchSpanProcessor({
			exporter: options.exporter ?? new ConsoleSpanExporter(),
			maxQueueSize: 2048,
			maxExportBatchSize: 512,
		});

	const provider = new TracerProvider({
		resource: createTelemetryResource(options),
		spanProcessors: [spanProcessor],
	});

	// sdk-trace 3 intentionally has no Node-specific provider that mutates
	// process globals. Register each Node runtime boundary explicitly.
	context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
	propagation.setGlobalPropagator(
		new CompositePropagator({
			propagators: [new W3CTraceContextPropagator(), new W3CBaggagePropagator()],
		}),
	);
	trace.setGlobalTracerProvider(provider);

	if (options.autoShutdown ?? true) {
		const shutdown = async (): Promise<void> => {
			await provider.shutdown();
		};

		const signals: Array<NodeJS.Signals> = ["SIGINT", "SIGTERM"];
		for (const signal of signals) {
			process.once(signal, () => {
				void shutdown().finally(() => process.exit(0));
			});
		}
	}

	return provider;
}

export function createSpan<T>(
	name: string,
	callback: (span: Span) => T,
	options?: { readonly kind?: SpanKind; readonly attributes?: Attributes },
): T {
	const tracer = trace.getTracer("qnsp");
	const spanOptions: SpanOptions = {};
	if (options?.kind !== undefined) {
		spanOptions.kind = options.kind;
	}
	if (options?.attributes !== undefined) {
		spanOptions.attributes = options.attributes;
	}

	const execute = (span: Span): T => {
		try {
			return callback(span);
		} catch (error) {
			span.recordException(error as Error);
			span.setStatus({ code: SpanStatusCode.ERROR });
			throw error;
		} finally {
			span.end();
		}
	};

	if (Object.keys(spanOptions).length === 0) {
		return tracer.startActiveSpan(name, execute);
	}

	return tracer.startActiveSpan(name, spanOptions, execute);
}
