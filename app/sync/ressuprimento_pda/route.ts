import z from "zod";
import { getTokenNoLocal } from "@/lib/pda";

const PedidoSchema = z
  .object({
    codigoPedido: z.string(),
    cliente: z.string(),
    descricaoStatus: z.string(),
  })
  .transform((obj) => {
    const [codigoPedido, codigoRelativo_] = obj.codigoPedido.split("/").map((s) => s.trim());
    const codigoRelativo = codigoRelativo_ ?? codigoPedido;
    const vinculo = codigoRelativo_ != null && !codigoRelativo_.startsWith(codigoPedido);

    return {
      ...obj,
      codigoPedido,
      codigoRelativo,
      vinculo,
    };
  });

const RessuprimentoSchema = z.object({
  origem: z.string(),
  destino: z.string().optional(),
  status: z.string(),
  tipoEndereco: z.string().optional(),
  produto: z.string(),
  quantidade: z.number(),
  quantidadeEndereco: z.number(),
});

class PdaRequestError extends Error {
  constructor(
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "PdaRequestError";
  }
}

function describeError(error: unknown) {
  if (error instanceof z.ZodError) {
    return {
      name: error.name,
      message: error.message,
      issues: error.issues,
    };
  }

  if (error instanceof Error) {
    return { name: error.name, message: error.message };
  }

  return { name: "UnknownError", message: String(error) };
}

async function fetchPda<T>(
  url: string,
  init: RequestInit,
  schema: z.ZodType<T>,
  operation: string,
) {
  const context = {
    operation,
    endpoint: url,
    method: init.method ?? "GET",
  };
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    throw new PdaRequestError("PDA request could not be completed", {
      ...context,
      cause: describeError(error),
    });
  }

  if (!response.ok) {
    let responseBody: string | undefined;
    let responseBodyReadError: ReturnType<typeof describeError> | undefined;
    try {
      responseBody = await response.text();
    } catch (error) {
      responseBodyReadError = describeError(error);
    }

    throw new PdaRequestError("PDA returned an unsuccessful response", {
      ...context,
      status: response.status,
      statusText: response.statusText,
      responseBody: responseBody?.slice(0, 4000),
      responseBodyTruncated: (responseBody?.length ?? 0) > 4000,
      ...(responseBodyReadError ? { responseBodyReadError } : {}),
    });
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    throw new PdaRequestError("PDA response was not valid JSON", {
      ...context,
      status: response.status,
      cause: describeError(error),
    });
  }

  const parsed = await schema.safeParseAsync(payload);
  if (!parsed.success) {
    throw new PdaRequestError("PDA response did not match the expected format", {
      ...context,
      status: response.status,
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

export async function GET() {
  try {
    let authorization: string;
    try {
      authorization = await getTokenNoLocal();
    } catch (error) {
      throw new PdaRequestError("PDA authentication failed", {
        operation: "authentication",
        endpoint: "https://api.pdahub.com.br/api/Autenticacao",
        method: "POST",
        cause: describeError(error),
      });
    }

    const pedidos = await fetchPda(
      "https://api.pdahub.com.br/api/Relatorio/Pedido",
      {
        headers: {
          accept: "application/json, text/plain, */*",
          "accept-language": "pt-BR,pt;q=0.9",
          authorization,
          "cache-control": "no-cache",
          "content-type": "application/json",
          pragma: "no-cache",
          priority: "u=1, i",
        },
        referrer: "https://wms.pdahub.com.br/",
        body: JSON.stringify({
          CodigoStatus: "9",
          CodigoCliente: 30,
          codigoEcCliente: null,
          CodigoPedido: null,
          codigoTransportadora: null,
          notaFiscal: null,
          tipoPedido: null,
          inicio: new Date(Date.now() - 43_200 * 60_000).toISOString().substring(0, 10),
          //                            ^        ^
          //                            |        L 60 minutos em ms
          //                            L 1 mes em minutos
          fim: new Date().toISOString().substring(0, 10),
          periodo: null,
          user: 1297,
          filial: null,
          pedidoEcom: null,
          marketplace: null,
          dataEntrega: null,
          codigoMarca: null,
          observacao: null,
        }),
        method: "PATCH",
      },
      PedidoSchema.array(),
      "fetch orders",
    );

    const pedidosComItens = await Promise.all(
      pedidos.map((pedido) =>
        fetchPda(
          "https://api.pdahub.com.br/api/Relatorio/Ressuprimento",
          {
            headers: {
              accept: "application/json, text/plain, */*",
              "accept-language": "pt-BR,pt;q=0.9",
              authorization,
              "cache-control": "no-cache",
              "content-type": "application/json",
              pragma: "no-cache",
              priority: "u=1, i",
            },
            referrer: "https://wms.pdahub.com.br/",
            body: JSON.stringify({
              CodigoCliente: "30",
              user: "1297",
              origem: null,
              destino: null,
              descricaoProduto: null,
              CodigoPedido: pedido.codigoPedido,
              tipo: null,
              status: null,
              tipoEndereco: null,
              curvaABC: null,
              dataInicio: null,
              dataFim: null,
            }),
            method: "PATCH",
          },
          RessuprimentoSchema.array(),
          `fetch replenishment for order ${pedido.codigoPedido}`,
        ),
      ),
    );

    return Response.json(pedidosComItens);
  } catch (error) {
    const isUpstreamError = error instanceof PdaRequestError;
    const details =
      error instanceof PdaRequestError
        ? error.details
        : { cause: describeError(error) };
    const message = error instanceof Error ? error.message : String(error);
    console.error("[sync/ressuprimento_pda] Failed to retrieve PDA data:", {
      message,
      details,
    });
    return Response.json(
      {
        error: message,
        name: error instanceof Error ? error.name : "UnknownError",
        details,
      },
      { status: isUpstreamError ? 502 : 500 },
    );
  }
}
