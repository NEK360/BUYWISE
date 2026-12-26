import type { CSSProperties } from 'react';

export function CatLoader({ size = 112 }: { size?: number }) {
  const style = { width: size, height: size * 0.594 } satisfies CSSProperties;
  return <span className="loading-cat" style={style} role="status" aria-label="Загрузка">
    <svg viewBox="0 0 640 380" aria-hidden="true" focusable="false">
      <g className="cat-loader-body">
        <path d="M111 267C58 279 57 218 104 211" fill="none" stroke="#A95525" strokeWidth="22" strokeLinecap="round"/>
        <path d="M106 267c-16-47 21-91 74-102 59-13 128 15 139 71 8 39-13 75-58 82H151c-23-8-38-24-45-51z" fill="#D9823B" stroke="#A95525" strokeWidth="7" strokeLinejoin="round"/>
        <ellipse cx="198" cy="292" rx="45" ry="29" fill="#F5C29C" stroke="#A95525" strokeWidth="5"/>
        <path d="M125 164 112 76l77 47M224 121l42-79 32 102" fill="#D9823B" stroke="#A95525" strokeWidth="8" strokeLinejoin="round"/>
        <path d="M131 93 141 140 169 126M251 72l-5 53 32-10" fill="#F4B58B"/>
        <ellipse cx="196" cy="160" rx="75" ry="67" fill="#E99650" stroke="#A95525" strokeWidth="7"/>
        <path d="M132 167c8-32 31-52 62-55 38 3 62 25 68 55-5 29-34 47-66 47-32 0-58-17-64-47z" fill="#F7C59D"/>
        <ellipse cx="169" cy="159" rx="9" ry="14" fill="#273D35"/><ellipse cx="222" cy="159" rx="9" ry="14" fill="#273D35"/>
        <circle cx="172" cy="155" r="3" fill="#FFFFFF"/><circle cx="225" cy="155" r="3" fill="#FFFFFF"/>
        <path d="m187 180 9 7 9-7-9-8z" fill="#9D5149"/>
        <path d="M196 187q-8 13-18 5m18-5q8 13 18 5" fill="none" stroke="#7B4137" strokeWidth="4" strokeLinecap="round"/>
        <path d="M131 185 92 178M135 197 99 203M257 185 295 177M255 198 291 207" fill="none" stroke="#A95525" strokeWidth="3" strokeLinecap="round"/>
      </g>
      <g className="cat-loader-paw">
        <path d="M248 205q42 12 70 40" fill="none" stroke="#A95525" strokeWidth="30" strokeLinecap="round"/>
        <path d="M248 205q42 12 70 40" fill="none" stroke="#F2B17B" strokeWidth="21" strokeLinecap="round"/>
        <ellipse cx="324" cy="247" rx="22" ry="16" fill="#F2B17B" stroke="#A95525" strokeWidth="4"/>
        <path d="M314 244q-6-9-12-3m28 3q7-9 13-2" fill="none" stroke="#A95525" strokeWidth="3" strokeLinecap="round"/>
      </g>
      <g className="cat-loader-ball cat-loader-ball-ozon">
        <circle cx="397" cy="264" r="42" fill="#1269D8" stroke="#0A4BA9" strokeWidth="4"/>
        <path d="M366 254q31-31 60 1t-2 37q-34 17-57-10t-1-28" fill="none" stroke="#78B8FF" strokeWidth="5" strokeLinecap="round"/>
        <path d="M370 275q28-24 54 2" fill="none" stroke="#78B8FF" strokeWidth="4" strokeLinecap="round"/>
        <text x="397" y="270" textAnchor="middle" fill="#FFFFFF" fontSize="18" fontWeight="800">OZON</text>
      </g>
      <g className="cat-loader-ball cat-loader-ball-wb">
        <circle cx="502" cy="300" r="35" fill="#8E20B7" stroke="#68138D" strokeWidth="4"/>
        <path d="M477 289q24-25 50 0t-3 29q-26 13-46-8" fill="none" stroke="#D991F0" strokeWidth="5" strokeLinecap="round"/>
        <text x="502" y="307" textAnchor="middle" fill="#FFFFFF" fontSize="21" fontWeight="800">WB</text>
      </g>
      <g className="cat-loader-ball cat-loader-ball-yandex">
        <circle cx="366" cy="342" r="29" fill="#E5B21C" stroke="#B4870B" strokeWidth="4"/>
        <path d="M346 335q20-20 41 0t-2 23q-22 11-38-7" fill="none" stroke="#FFE278" strokeWidth="4" strokeLinecap="round"/>
        <text x="366" y="340" textAnchor="middle" fill="#302712" fontSize="9" fontWeight="800">Яндекс</text>
        <text x="366" y="351" textAnchor="middle" fill="#302712" fontSize="8" fontWeight="800">Маркет</text>
      </g>
      <g className="cat-loader-ball cat-loader-ball-ali">
        <circle cx="575" cy="235" r="30" fill="#DF2E3C" stroke="#A81E2B" strokeWidth="4"/>
        <path d="M554 225q21-20 42 0t-3 24" fill="none" stroke="#FF9BA0" strokeWidth="4" strokeLinecap="round"/>
        <text x="575" y="241" textAnchor="middle" fill="#FFFFFF" fontSize="14" fontWeight="800">Ali</text>
      </g>
    </svg>
  </span>;
}
