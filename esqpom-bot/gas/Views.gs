function render_(view,ctx) {
  const {screen,data:d,to}=view
  const lines=[], rows=[]
  const status={NEW:'Новое',WORK:'В работе',WAIT:'Ожидает ответа',DONE:'Готово',CANCELLED:'Отменено'}
  const labels={take:'Взять',ask:'Уточнить',done:'Готово',withdraw:'Отменить задачу',
    reply:'Ответить',raise:'Решение руководителя',first:'Поставить первым'}
  function button(text,op,ref='',rev=0) {
    return {text,callback_data:[op,ref,rev].join('|')}
  }
  function row(...choices) {
    const valid=choices.filter(b=>b && /^[a-z_]+\|[A-Za-z0-9]*\|\d+$/.test(b.callback_data) &&
      b.callback_data.length<=64)
    if (valid.length) rows.push(valid)
  }
  const due=t=>ctx.formatDue(t.due,ctx.tz)+' '+ctx.tz
  const summary=t=>t.id+' · '+status[t.status]+' · '+due(t)
  const details=t=>ctx.kinds[t.kind]+' · № '+t.doc
  const author=t=>ctx.users[t.owner]?.name || 'Автор'
  const draft=d.draft
  switch(screen) {
    case 'home':
      lines.push('Очередь филиала. Выберите действие.')
      if (['manager','lead'].includes(d.role)) row(button('Новое','new'),button('Мои','mine'))
      if (d.role==='helper') row(button('Очередь','queue'),button('Ожидают ответа','waiting'))
      if (d.role==='lead') row(button('Контроль','control'))
      break
    case 'kind':
      lines.push('Что нужно сделать?')
      for (const op of ['pass','upd','ship']) row(button(ctx.kinds[op],op,draft.id,draft.rev))
      break
    case 'input':
      if (draft.step==='ASK') lines.push('Введите вопрос по задаче '+draft.ref+' до 180 знаков.')
      else if (draft.step==='REPLY') lines.push('Введите ответ по задаче '+draft.ref+' до 180 знаков.')
      else lines.push(ctx.kinds[draft.kind]+'. Введите номер документа и срок ('+ctx.tz+').',
        'Например, 00123 25.12.2030 15:00. Без даты срок сегодня.',
        'После времени можно добавить заметку до 180 знаков.')
      break
    case 'check':
      lines.push('Проверьте перед регистрацией',details(draft),'Срок '+due(draft))
      if (draft.note) lines.push(draft.note)
      lines.push('Для исправления сбросьте ввод и нажмите /new.')
      row(button('Подтвердить','confirm',draft.id,draft.rev))
      break
    case 'card': {
      const t=d.task
      lines.push(summary(t),details(t),'Автор · '+author(t))
      if (t.first) lines.push('Первым на этот срок')
      if (t.raised) lines.push('Передано руководителю')
      if (t.note) lines.push(t.note)
      if (t.question) lines.push('Вопрос · '+t.question)
      if (t.answer) lines.push('Ответ · '+t.answer)
      for (const op of d.actions) if (labels[op]) row(button(labels[op],op,t.id,t.rev))
      break
    }
    case 'list':
      lines.push(d.title+' · '+d.page+'/'+d.pages)
      if (!d.items.length) lines.push('Задач нет.')
      for (const t of d.items) {
        lines.push(summary(t),details(t))
        row(button('Открыть '+t.id,'open',t.id,t.rev))
      }
      row(d.page>1 && button('Назад',d.op,d.page-1),d.page<d.pages && button('Далее',d.op,d.page+1))
      break
    case 'control':
      lines.push('Контроль','Открыто '+d.open+' · Просрочено '+d.late,
        'Ожидают ответа '+d.waiting+' · Готово сегодня '+d.doneToday)
      row(button('Все открытые','all'),button('Просроченные','late'))
      for (const pair of d.conflicts) {
        const block=['Что сделать первым? '+due(pair[0]),...pair.map(t=>t.id+' · '+details(t)+' · '+author(t))]
        if (lines.concat(block).join('\n').length>4000 || rows.length>=49) {
          lines.push('Другие пары доступны через «Все открытые».')
          break
        }
        lines.push(...block)
        row(...pair.map(t=>button('Сначала '+t.id,'first',t.id,t.rev)))
      }
      break
    case 'notice':
      lines.push(d.text)
      break
  }
  if (['kind','input','check'].includes(screen)) row(button('Сбросить ввод','cancel',draft.id,draft.rev))
  const payload={chat_id:to,text:lines.join('\n').slice(0,4096).replace(/[\uD800-\uDBFF]$/,'')}
  if (rows.length) payload.reply_markup={inline_keyboard:rows}
  return payload
}
