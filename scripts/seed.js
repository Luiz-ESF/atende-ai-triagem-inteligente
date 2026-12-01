/**
 * Popula o banco com mensagens realistas de clientes (dados fictícios)
 * para demonstrar o painel. Uso: npm run seed
 */
import { openDatabase } from '../src/db.js';
import { processMessage } from '../src/triage/index.js';

// Documentos abaixo são números de TESTE gerados para validar o mascaramento.
const MENSAGENS = [
  { canal: 'WHATSAPP', contato: '5511987654321', texto: 'Boa tarde, preciso da segunda via do boleto de novembro, meu CPF é 529.982.247-25' },
  { canal: 'WHATSAPP', contato: '5521912345678', texto: 'O SISTEMA ESTÁ FORA DO AR DESDE AS 8H!!! Minha loja está parada e perdendo vendas, isso é um absurdo' },
  { canal: 'EMAIL', contato: 'compras@exemplo.com.br', texto: 'Olá, somos uma empresa com 120 funcionários (CNPJ 11.222.333/0001-81) e queremos um orçamento do plano Enterprise com demonstração.' },
  { canal: 'WHATSAPP', contato: '5531998887766', texto: 'Meu pedido era pra chegar dia 20 e até agora nada, o rastreio não atualiza há 5 dias. Quero saber onde está.' },
  { canal: 'CHAT', contato: 'cliente.chat.8812', texto: 'Quero cancelar minha assinatura. Vou para o concorrente, o suporte de vocês demora demais.' },
  { canal: 'EMAIL', contato: 'ana.souza@exemplo.com', texto: 'Fui cobrada duas vezes no cartão 4111 1111 1111 1111 este mês. Quero o estorno urgente.' },
  { canal: 'WHATSAPP', contato: '5541977776666', texto: 'Já abri reclamação no Reclame Aqui e vou ao Procon se não resolverem a troca do produto com defeito.' },
  { canal: 'EMAIL', contato: 'joao.lima@exemplo.com', texto: 'Com base na LGPD, solicito a exclusão de todos os meus dados pessoais da base de vocês.' },
  { canal: 'CHAT', contato: 'cliente.chat.1290', texto: 'Não consigo acessar minha conta, diz que a senha está errada mas eu acabei de trocar.' },
  { canal: 'WHATSAPP', contato: '5511955554444', texto: 'Paguei via Pix há 2 horas e o pedido ainda aparece como aguardando pagamento.' },
  { canal: 'EMAIL', contato: 'financeiro@exemplo.ind.br', texto: 'A nota fiscal veio com a razão social errada, precisamos da correção para fechar o mês.' },
  { canal: 'WHATSAPP', contato: '5511944443333', texto: 'Queria agradecer a atendente Carla, resolveu meu problema rapidinho. Excelente atendimento!' },
];

const repo = openDatabase();
for (const m of MENSAGENS) {
  const t = await processMessage(repo, m);
  console.log(`${t.protocolo}  ${t.prioridade}  ${t.categoria.padEnd(18)} ${t.fila.padEnd(28)} ${t.motor}`);
}
repo.close();
console.log(`\n${MENSAGENS.length} chamados criados.`);
