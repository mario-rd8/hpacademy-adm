/**
 * Modelo padrão oficial de Cláusulas Contratuais — HP Academy
 * Baseado no instrumento oficial (14 cláusulas) + identificação automática e aceite eletrônico (Lei nº 14.063/2020).
 */

const COMMON_CLAUSES_2_TO_14 = `2. O CONTRATADO se compromete a ministrar a instrução educacional por meio de aulas, atividades e demais práticas pedagógicas, de acordo com a natureza e as características do curso ao qual o CONTRATANTE aderiu por meio deste instrumento.

3. São de atribuição exclusiva do CONTRATADO o planejamento, a organização e a execução dos serviços educacionais, incluindo orientação didático-pedagógica, seleção de materiais, definição de metodologias e demais providências inerentes à atividade docente, sem qualquer ingerência do CONTRATANTE.

4. No ato da matrícula, o CONTRATANTE deverá efetuar o pagamento da 1ª parcela (matrícula), considerada arras (sinal) e princípio de pagamento, nos termos dos artigos 417 a 420 do Código Civil, garantindo a qualquer das partes o direito de arrependimento até o início das atividades escolares. O pagamento da taxa de matrícula implica concordância expressa com o valor das parcelas subsequentes, ressalvadas as hipóteses de desconto previstas na cláusula 7 deste instrumento.

5. Caso o CONTRATANTE exerça o direito de arrependimento previsto na cláusula anterior, perderá o valor pago, que ficará em favor do CONTRATADO. Se o arrependimento for do CONTRATADO, este restituirá o valor recebido, acrescido de importância equivalente, conforme o art. 420 do Código Civil.

6. Como contraprestação pelos serviços educacionais contratados, o CONTRATANTE pagará ao CONTRATADO, além da taxa de matrícula, parcelas mensais e sucessivas, de igual valor, de fevereiro a dezembro (ou a partir do mês da matrícula, caso esta seja realizada após fevereiro), com vencimento no dia {{dia_vencimento}} de cada mês, conforme valores e condições previstos neste instrumento.

7. O CONTRATADO poderá conceder, durante a vigência deste contrato, desconto para pagamento pontual das parcelas mensais efetuado até o dia {{dia_vencimento}} do respectivo mês. O desconto não se aplica à taxa de matrícula, que deverá ser paga integralmente.

8. A política de descontos prevista na cláusula 7, bem como outros programas de estímulo à adimplência ou de pagamento antecipado, poderá ser revista, modificada ou descontinuada a critério exclusivo do CONTRATADO.

9. Em caso de inadimplência, o pagamento realizado após a data de vencimento acarretará:
a) perda dos descontos e vantagens concedidos na matrícula;
b) incidência de juros e multa sobre o valor da mensalidade;
c) impossibilidade de participação do(a) aluno(a) nas aulas a partir do primeiro dia de inadimplência, conforme a data de vencimento estabelecida na cláusula 6.

10. Em caso de atraso superior a 30 (trinta) dias de qualquer parcela, o CONTRATADO poderá propor ação de cobrança e efetuar a inscrição do débito em cadastros de proteção ao crédito, nos termos do art. 43 e seguintes da Lei nº 8.078/90.

11. Não haverá devolução de parcelas já pagas pelo CONTRATANTE, em caso de desistência, abandono do curso, cancelamento de matrícula ou qualquer outro motivo alheio ao CONTRATADO.

12. A ausência do(a) aluno(a) às atividades escolares, ainda que por período prolongado, não isenta o CONTRATANTE do pagamento das parcelas vincendas, uma vez que a vaga permanece reservada e os serviços educacionais continuam à disposição até o término do curso ou até a formalização do pedido de cancelamento da matrícula.

13. Caso haja necessidade de cancelamento do curso, este deverá ser solicitado por escrito, até o dia 20 do mês da solicitação, para que o CONTRATANTE tenha isenção do pagamento da parcela do mês subsequente.

14. Para dirimir quaisquer controvérsias decorrentes deste contrato, fica eleito o Foro da Comarca de Recife – PE, com renúncia a qualquer outro, por mais privilegiado que seja, facultado ao CONTRATADO optar pelo foro do domicílio do CONTRATANTE nas ações de cobrança.

E, por estarem justos e contratados, firmam o presente instrumento por meio de assinatura eletrônica válida nos termos da Lei nº 14.063/2020 e MP nº 2.200-2/2001, para que produza seus efeitos legais.

Recife, {{data_hoje}}.`;

export const DEFAULT_SSA_CONTRACT_TEMPLATE = `IDENTIFICAÇÃO DA MATRÍCULA
Aluno(a): {{nome_aluno}} (Matrícula #{{matricula}}) • Ano Letivo: {{ano_letivo}}
Responsável Financeiro: {{nome_responsavel}} • CPF: {{cpf_responsavel}} • E-mail: {{email_responsavel}}
Cursos e Turmas Contratados:
{{cursos_turmas}}
Mensalidade Líquida Acordada: {{valor_mensal}} • Vencimento: dia {{dia_vencimento}} de cada mês

CLÁUSULAS CONTRATUAIS

1. O presente Contrato de Prestação de Serviços Educacionais é celebrado entre ESPAÇO QUÍMICA PROFESSOR PAULO WENDEL EIRELI – EPP, inscrito no CNPJ nº 18.813.065/0001-11, doravante denominado CONTRATADO, e {{nome_responsavel}}, CPF nº {{cpf_responsavel}}, doravante denominado(a) CONTRATANTE, sob a égide da Lei nº 8.078, de 11 de setembro de 1990 (Código de Defesa do Consumidor).

${COMMON_CLAUSES_2_TO_14}`;

export const DEFAULT_TEACHER_CONTRACT_TEMPLATE = `IDENTIFICAÇÃO DA MATRÍCULA
Aluno(a): {{nome_aluno}} (Matrícula #{{matricula}}) • Ano Letivo: {{ano_letivo}}
Responsável Financeiro: {{nome_responsavel}} • CPF: {{cpf_responsavel}} • E-mail: {{email_responsavel}}
Matérias e Turmas Contratadas:
{{cursos_turmas}}
Mensalidade Líquida Acordada: {{valor_mensal}} • Vencimento: dia {{dia_vencimento}} de cada mês

CLÁUSULAS CONTRATUAIS

1. O presente Contrato de Prestação de Serviços Educacionais é celebrado entre {{professor}}, inscrito(a) no CPF/CNPJ nº {{cpf_professor}}, doravante denominado(a) CONTRATADO(A), e {{nome_responsavel}}, CPF nº {{cpf_responsavel}}, doravante denominado(a) CONTRATANTE, sob a égide da Lei nº 8.078, de 11 de setembro de 1990 (Código de Defesa do Consumidor).

${COMMON_CLAUSES_2_TO_14}`;
