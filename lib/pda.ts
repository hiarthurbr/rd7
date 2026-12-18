import type z from "zod";
import { dashboard_data_schema, type status_pedido_pda_enum, token_schema } from "./schemas";

const TOKEN_KEY = "PDA:TOKEN";

export async function getTokenNoLocal() {
  const response = await fetch("https://api.pdahub.com.br/api/Autenticacao", {
    headers: {
      accept: "application/json, text/plain, */*",
      "accept-encoding": "gzip, deflate, br, zstd",
      "accept-language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
      "content-type": "application/json",
      origin: "https://admin.pdahub.com.br",
      priority: "u=1, i",
      referer: "https://admin.pdahub.com.br/",
      "sec-ch-ua": '"Google Chrome";v="159", "Not/A)Brand";v="8", "Chromium";v="159"',
      "sec-ch-ua-mobile": "?0",
      "sec-ch-ua-platform": '"Windows"',
      "sec-fetch-dest": "empty",
      "sec-fetch-mode": "cors",
      "sec-fetch-site": "cross-site",
      "user-agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36",
    },
    body: JSON.stringify({ Login: "arthur.bufalo" }),
    method: "POST",
  });

  if (!response.ok) {
    let responseBody: string;
    try {
      responseBody = await response.text();
    } catch (error) {
      const cause =
        error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      throw new Error(
        `PDA authentication request failed with status ${response.status} ${response.statusText}; unable to read response body: ${cause}`,
      );
    }

    const truncated = responseBody.length > 4000;
    responseBody = responseBody.slice(0, 4000);
    throw new Error(
      `PDA authentication request failed with status ${response.status} ${response.statusText}${
        truncated ? " (response body truncated to 4000 characters)" : ""
      }: ${responseBody}`,
    );
  }

  const payload: unknown = await response.json();
  const token = await token_schema.parseAsync(payload);
  return `Bearer ${token.accessToken}` as const;
}

export async function getToken() {
  const curr_token = token_schema.safeParse(JSON.parse(localStorage.getItem(TOKEN_KEY) ?? "{}"));
  if (!curr_token.success || new Date() > new Date(curr_token.data.expiration)) {
    console.log("Refreshing token...");
    return await fetch("https://api.pdahub.com.br/api/Autenticacao", {
      headers: {
        accept: "application/json, text/plain, */*",
        "content-type": "application/json",
      },
      body: JSON.stringify({ Login: "arthur.bufalo" }),
      method: "POST",
    })
      .then((r) => r.json())
      .then(token_schema.parseAsync)
      .then((token) => {
        localStorage.setItem(TOKEN_KEY, JSON.stringify(token));
        return `Bearer ${token.accessToken}` as const;
      });
  }
  console.log("Current token expires on:", curr_token.data.expiration);
  return `Bearer ${curr_token.data.accessToken}` as const;
}

export async function get_dashboard_data() {
  const token = await getToken();

  const data = await fetch("https://prd-apidash-wms.pdacloud.com.br/Dash/Progresso", {
    headers: {
      accept: "application/json, text/plain, */*",
      "accept-language": "pt-BR,pt;q=0.9",
      authorization: token,
    },
    referrer: "https://bi.pdahub.com.br/",
    body: null,
    method: "GET",
  })
    .then((res) => res.json())
    .then(dashboard_data_schema.parseAsync);

  console.log(data);

  return data;
}

export async function get_relatorio_separacao(payload: {
  produto?: string;
  pedido?: string;
  status?: z.infer<typeof status_pedido_pda_enum>;
  data?: { inicio: Date; fim: Date };
}) {}
