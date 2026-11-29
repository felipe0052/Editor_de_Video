# Política de privacidade — Editor de Vídeo

*Privacy policy (English summary at the end).*

O Editor de Vídeo roda no seu computador. **Ele não tem conta, não coleta estatísticas de uso e não envia
nada para o autor do app.** Seus vídeos, projetos e legendas ficam nos seus arquivos.

## O que só acontece se você pedir

| Recurso | O que sai do seu computador | Para onde | Como desligar |
|---|---|---|---|
| **Assistente de IA** (Claude ou Gemini) | O que você escreve no pedido, um resumo do projeto (nomes dos arquivos, tempos dos clipes, textos e legendas), a transcrição da fala quando a IA pede, e quadros do vídeo em JPEG (até 512 px) quando a IA pede para ver o vídeo | Para a Anthropic (Claude) ou o Google (Gemini), conforme a chave que **você** colar. O uso segue a política de privacidade de quem você escolheu | Não cole chave, ou esconda o assistente no botão **🤖 IA** no topo (escondido, nada da IA roda) |
| **Vídeo de referência do YouTube** | O link que você colar | O YouTube (o app baixa o vídeo e as legendas com o yt-dlp para a IA analisar) | Não cole links |

Nada disso acontece sozinho: só quando você usa o recurso.

## O que fica guardado no seu computador

- **Chaves da IA:** guardadas pelo app neste computador, sem criptografia própria. Não use o app num
  computador compartilhado com a sua chave salva. O botão 🔑 ao lado de "Enviar", no painel da IA, apaga a chave salva.
- **Preferências** (modo de edição, atalhos, mostrar a IA, último projeto aberto).
- **Salvamento automático** do projeto (`.mev.autosave`) e **versões leves** (proxy) de vídeos 4K, na pasta
  de cache do app. Os arquivos originais nunca são alterados.
- **Registro de erros da interface** (`editor_frontend.log`, na pasta temporária), que só fica no seu computador.

## Atualizações

Quando a atualização automática estiver ligada, o app consulta a página de versões do projeto no GitHub
(`github.com/felipe0052/Editor_de_Video/releases`) para saber se há uma versão nova. Essa consulta não
envia dados seus; o GitHub recebe o seu endereço IP, como em qualquer acesso a um site.

## Contato

Dúvidas: https://github.com/felipe0052/Editor_de_Video/issues

---

**English summary.** This program will not transfer any information to other networked systems unless
specifically requested by the user. The AI assistant sends your prompt, a project summary, transcripts and
video frames to Anthropic or Google only when you use it with your own API key; it can be hidden with the
"🤖 IA" button. YouTube reference links are fetched with yt-dlp only when you paste one. There is no telemetry.
