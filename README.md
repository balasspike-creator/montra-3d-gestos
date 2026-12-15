# Montra 3D — Controlo por Gestos

Montra interativa em 3D com **Vite + TypeScript + Three.js + MediaPipe HandLandmarker**, controlada por gestos da mão (ou rato/toque) e com **Modo Desafio**, **Vista Explodida**, **Zoom** e **áudio sintetizado**.

## Funcionalidades
- **Pinça (landmarks 4 e 8)**: roda o objeto 3D com interpolação linear (`lerp`) para eliminar tremores.
- **Mão aberta + deslize rápido** (cooldown de 0,7s): alterna entre os 3 artefactos (*Giroscópio Armilar*, *Cristal Prismático* e *Escultura Toroidal*).
- **Vista Explodida (`Explodir` / tecla `E`)**: separa as camadas e sub-peças de cada artefacto no espaço 3D.
- **Modo Desafio (`Desafio`)**: alinha o artefacto com o anel alvo antes dos 45s para somar pontos e combos.
- **Zoom & Toque**: roda do rato ou pinça com 2 dedos no telemóvel.

## Executar localmente
```bash
npm install
npm run dev
```
