import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Link, navigate, normalizePath, usePathname } from "./router";

function Where() {
  return <p data-testid="path">{usePathname()}</p>;
}

beforeEach(() => window.history.replaceState(null, "", "/"));
afterEach(() => window.history.replaceState(null, "", "/"));

describe("roteador mínimo", () => {
  it("normaliza a barra final e mantém a raiz", () => {
    expect(normalizePath("/rag/")).toBe("/rag");
    expect(normalizePath("/rag///")).toBe("/rag");
    expect(normalizePath("/")).toBe("/");
    expect(normalizePath("")).toBe("/");
  });

  it("lê o caminho atual da URL, inclusive ao abrir direto em /rag", () => {
    window.history.replaceState(null, "", "/rag");
    render(<Where />);
    expect(screen.getByTestId("path")).toHaveTextContent("/rag");
  });

  it("navigate troca o caminho e avisa quem lê", () => {
    render(<Where />);
    act(() => navigate("/rag"));
    expect(screen.getByTestId("path")).toHaveTextContent("/rag");
    expect(window.location.pathname).toBe("/rag");
  });

  it("o botão voltar (popstate) atualiza o caminho", () => {
    render(<Where />);
    act(() => navigate("/rag"));
    act(() => {
      window.history.replaceState(null, "", "/");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.getByTestId("path")).toHaveTextContent("/");
  });

  it("Link navega sem recarregar no clique simples e expõe o href", () => {
    render(
      <>
        <Link to="/rag">RAG</Link>
        <Where />
      </>,
    );
    const link = screen.getByRole("link", { name: "RAG" });
    expect(link).toHaveAttribute("href", "/rag");
    expect(fireEvent.click(link)).toBe(false); // preventDefault chamado
    expect(screen.getByTestId("path")).toHaveTextContent("/rag");
  });

  it("Link deixa o navegador agir com Ctrl-clique, botão do meio e target=_blank", () => {
    render(
      <>
        <Link to="/rag">RAG</Link>
        <Link to="/rag" target="_blank">
          Nova aba
        </Link>
        <Where />
      </>,
    );
    expect(fireEvent.click(screen.getByRole("link", { name: "RAG" }), { ctrlKey: true })).toBe(
      true,
    );
    expect(fireEvent.click(screen.getByRole("link", { name: "RAG" }), { button: 1 })).toBe(true);
    expect(fireEvent.click(screen.getByRole("link", { name: "Nova aba" }))).toBe(true);
    expect(screen.getByTestId("path")).toHaveTextContent("/");
  });
});
