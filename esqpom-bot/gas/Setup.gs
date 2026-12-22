function setWebhook() {
  const cfg=config_()
  const base=PropertiesService.getScriptProperties().getProperty('WEBAPP_URL')
  if (!cfg || !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(base))
    return {ok:false,code:0,retryAfter:0}
  return telegram_('setWebhook',{url:base+'/'+cfg.hookPath,max_connections:1,
    allowed_updates:['message','callback_query'],drop_pending_updates:false})
}

function getWebhookInfo() {
  const summary=botRequest_('getWebhookInfo',{},true)
  console.log(JSON.stringify(summary))
  return summary
}

function deleteWebhook() {
  return telegram_('deleteWebhook',{drop_pending_updates:false})
}

function setupRecovery() {
  const triggers=ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==='recoverQueue')
  if (!triggers.length) ScriptApp.newTrigger('recoverQueue').timeBased().everyMinutes(5).create()
  for (const extra of triggers.slice(1)) ScriptApp.deleteTrigger(extra)
}

function stopRecovery() {
  for (const trigger of ScriptApp.getProjectTriggers())
    if (trigger.getHandlerFunction()==='recoverQueue') ScriptApp.deleteTrigger(trigger)
}
