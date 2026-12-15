/**
 * Desenho da Palmeirinha: um porquinho verde humanoide em proporção "chibi" (cabeça grande), de
 * camisa verde-escura com uma folha de palmeira como emblema, short e tênis claros. Desenho
 * original em SVG inline (sem imagem nem dependência, sem escudo ou marca de clube). Cores em
 * tokens `--mascot-*`; animações em `index.css`, dirigidas pelos atributos `data-state`,
 * `data-reaction` e `data-blink` do contêiner.
 */
export function PigArt() {
  return (
    <svg viewBox="0 0 36 52" focusable="false" className="mascot-art">
      <g className="mascot-body">
        <ellipse cx="18" cy="51" rx="11" ry="1.3" fill="var(--mascot-shadow)" />

        {/* pernas e tênis */}
        <g className="mascot-leg mascot-leg-a">
          <rect x="11.6" y="37" width="4.6" height="10" rx="2.3" fill="var(--mascot-body-deep)" />
          <rect x="10.2" y="45.4" width="7.6" height="4.8" rx="2.4" fill="var(--mascot-shoe)" />
        </g>
        <g className="mascot-leg mascot-leg-b">
          <rect x="19.8" y="37" width="4.6" height="10" rx="2.3" fill="var(--mascot-body-deep)" />
          <rect x="18.2" y="45.4" width="7.6" height="4.8" rx="2.4" fill="var(--mascot-shoe)" />
        </g>

        {/* short */}
        <path
          d="M10.4 33 H25.6 L26.6 41.5 H19.4 L18 37.8 L16.6 41.5 H9.4 Z"
          fill="var(--mascot-shorts)"
        />

        <g className="mascot-torso">
          {/* camisa */}
          <path d="M10.2 25.6 Q18 23.4 25.8 25.6 L26.4 34.4 H9.6 Z" fill="var(--mascot-shirt)" />
          <path
            d="M15.4 26.2 L18 29.8 L20.6 26.2"
            fill="none"
            stroke="var(--mascot-collar)"
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M19.6 31.6 Q22 28.8 24.2 31 Q22.2 33.8 19.6 31.6 Z"
            fill="var(--mascot-emblem)"
          />

          {/* braços */}
          <g className="mascot-arm mascot-arm-l">
            <rect x="6.8" y="25" width="4" height="5.2" rx="2" fill="var(--mascot-shirt)" />
            <rect x="7.2" y="28.6" width="3.2" height="6" rx="1.6" fill="var(--mascot-body)" />
            <circle cx="8.8" cy="35.2" r="2" fill="var(--mascot-body)" />
          </g>
          <g className="mascot-arm mascot-arm-r">
            <rect x="25.2" y="25" width="4" height="5.2" rx="2" fill="var(--mascot-shirt)" />
            <rect x="25.6" y="28.6" width="3.2" height="6" rx="1.6" fill="var(--mascot-body)" />
            <circle cx="27.2" cy="35.2" r="2" fill="var(--mascot-body)" />
          </g>

          {/* orelhas */}
          <g className="mascot-ear mascot-ear-l">
            <path d="M8.8 9.4 L6.6 1.8 L14.8 4.8 Z" fill="var(--mascot-body-deep)" />
            <path d="M9.8 7.6 L8.8 4 L12.4 5.4 Z" fill="var(--mascot-ear)" />
          </g>
          <g className="mascot-ear mascot-ear-r">
            <path d="M27.2 9.4 L29.4 1.8 L21.2 4.8 Z" fill="var(--mascot-body-deep)" />
            <path d="M26.2 7.6 L27.2 4 L23.6 5.4 Z" fill="var(--mascot-ear)" />
          </g>

          {/* cabeça */}
          <circle cx="18" cy="14.4" r="12.6" fill="var(--mascot-body)" />
          <circle cx="9.6" cy="18.4" r="2.3" fill="var(--mascot-cheek)" opacity="0.65" />
          <circle cx="26.4" cy="18.4" r="2.3" fill="var(--mascot-cheek)" opacity="0.65" />

          {/* olhos */}
          <g className="mascot-eye">
            <circle cx="12.8" cy="12.6" r="3.6" fill="var(--mascot-eye)" />
            <g className="mascot-pupil">
              <circle cx="12.8" cy="12.8" r="2" fill="var(--mascot-pupil)" />
              <circle cx="13.6" cy="11.9" r="0.7" fill="var(--mascot-eye)" />
            </g>
          </g>
          <g className="mascot-eye">
            <circle cx="23.2" cy="12.6" r="3.6" fill="var(--mascot-eye)" />
            <g className="mascot-pupil">
              <circle cx="23.2" cy="12.8" r="2" fill="var(--mascot-pupil)" />
              <circle cx="24" cy="11.9" r="0.7" fill="var(--mascot-eye)" />
            </g>
          </g>

          {/* focinho */}
          <ellipse cx="18" cy="19" rx="5.4" ry="4.1" fill="var(--mascot-snout)" />
          <ellipse cx="16.3" cy="18.9" rx="0.9" ry="1.4" fill="var(--mascot-nostril)" />
          <ellipse cx="19.7" cy="18.9" rx="0.9" ry="1.4" fill="var(--mascot-nostril)" />

          {/* boca: aparece só nas reações */}
          <path
            className="mascot-mouth mascot-mouth-smile"
            d="M15.4 23.2 q2.6 2.6 5.2 0"
            fill="none"
            stroke="var(--mascot-nostril)"
            strokeWidth="1.1"
            strokeLinecap="round"
          />
          <path
            className="mascot-mouth mascot-mouth-frown"
            d="M15.4 24.6 q2.6 -2.4 5.2 0"
            fill="none"
            stroke="var(--mascot-nostril)"
            strokeWidth="1.1"
            strokeLinecap="round"
          />
        </g>
      </g>

      {/* balão de emoção: fica sobre a cabeça, fora do corpo que se inclina */}
      <g className="mascot-bubble" transform="translate(18 -5)">
        <path
          className="mascot-bubble-heart"
          d="M0 4.5C-7.5 -0.5-5.5 -7.5 0 -3.8C5.5 -7.5 7.5 -0.5 0 4.5Z"
          fill="var(--mascot-heart)"
        />
        <path
          className="mascot-bubble-drop"
          d="M0 -6.5C3.2 -2 4.2 0.3 0 3.4C-4.2 0.3 -3.2 -2 0 -6.5Z"
          fill="var(--mascot-drop)"
        />
        <text
          className="mascot-bubble-curious"
          textAnchor="middle"
          y="3.5"
          fontSize="12"
          fontWeight="700"
          fill="var(--mascot-spark)"
        >
          !
        </text>
        <text
          className="mascot-bubble-missed"
          textAnchor="middle"
          y="3.5"
          fontSize="12"
          fontWeight="700"
          fill="var(--mascot-spark)"
        >
          ?
        </text>
      </g>
    </svg>
  );
}
