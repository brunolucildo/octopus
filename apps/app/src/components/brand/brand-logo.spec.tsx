import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BrandLogo } from "@/components/brand/brand-logo";

describe("BrandLogo", () => {
  it("mostra a palavra Octopus uma vez, sem tradução, com o símbolo decorativo", () => {
    const { container } = render(<BrandLogo />);

    const word = screen.getByText("Octopus");
    expect(word).toHaveAttribute("translate", "no");
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(container.textContent).toBe("Octopus");
  });

  it("só o símbolo tem nome acessível Octopus", () => {
    render(<BrandLogo variant="symbol" />);

    expect(screen.getByRole("img", { name: "Octopus" })).toBeInTheDocument();
  });

  it("desenha cabeça, cinco braços e cinco nós", () => {
    const { container } = render(<BrandLogo variant="symbol" />);

    expect(container.querySelectorAll("g[stroke] path")).toHaveLength(5);
    expect(container.querySelectorAll("circle")).toHaveLength(5);
  });

  it("na versão mono usa só currentColor, sem cores da marca", () => {
    const { container } = render(<BrandLogo variant="symbol" tone="mono" />);

    expect(container.querySelector(".text-primary")).toBeNull();
    expect(container.querySelector("svg")).toHaveAttribute("data-tone", "mono");
  });
});
