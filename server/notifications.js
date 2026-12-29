/**
 * Notificações automáticas (HEMO-9): transforma os lembretes de retorno
 * (60 dias homens, 90 mulheres) e o alerta de bolsas vencendo em avisos
 * prontos para o painel/app exibirem sem depender de WhatsApp manual.
 * Função pura: recebe as listas já calculadas e a data de hoje.
 */
export function buildNotifications({ today, returnReminders = [], expiringBags = [] }) {
  const notifications = [];

  for (const donor of returnReminders) {
    const due = donor.nextDonation <= today;
    notifications.push({
      id: `retorno-${donor.id}-${donor.nextDonation}`,
      kind: "retorno",
      urgency: due ? "agora" : "em-breve",
      title: due ? "Doador apto a retornar" : "Doador volta em breve",
      body: due
        ? `${donor.name} (${donor.bloodType}) já pode doar de novo desde ${donor.nextDonation}.`
        : `${donor.name} (${donor.bloodType}) poderá doar de novo em ${donor.nextDonation}.`,
      date: donor.nextDonation,
    });
  }

  for (const bag of expiringBags) {
    notifications.push({
      id: `bolsa-${bag.id}-${bag.expiresOn}`,
      kind: "bolsa",
      urgency: bag.urgency === "atencao" ? "em-breve" : "agora",
      title: bag.urgency === "vencida" ? "Bolsa vencida — descartar" : "Bolsa perto do vencimento",
      body: bag.urgency === "vencida"
        ? `Bolsa ${bag.bloodType} venceu em ${bag.expiresOn}.`
        : `Bolsa ${bag.bloodType} vence em ${bag.expiresOn} (${bag.daysLeft} dia(s)).`,
      date: bag.expiresOn,
    });
  }

  const rank = { agora: 0, "em-breve": 1 };
  notifications.sort((a, b) => rank[a.urgency] - rank[b.urgency] || a.date.localeCompare(b.date));
  return {
    today,
    total: notifications.length,
    urgent: notifications.filter((n) => n.urgency === "agora").length,
    notifications,
  };
}
