// Загружается до отрисовки формы входа.
window.dispatcherTheme=(()=>{
  const key='dispatcher.theme'
  const valid=value=>value==='light'||value==='dark'
  let mode='auto',telegram
  try{
    const saved=localStorage.getItem(key)
    if(valid(saved))mode=saved
  }catch{}
  const system=window.matchMedia?.('(prefers-color-scheme: dark)')
  function apply(){
    const automatic=valid(telegram?.colorScheme)?telegram.colorScheme:system?.matches?'dark':'light'
    document.documentElement.dataset.theme=mode==='auto'?automatic:mode
  }
  system?.addEventListener?.('change',apply)
  apply()
  return {
    get mode(){return mode},
    choose(value){
      mode=valid(value)?value:'auto'
      apply()
      try{localStorage.setItem(key,mode)}catch{}
    },
    connect(app){
      telegram=app
      app.onEvent?.('themeChanged',apply)
      apply()
    }
  }
})()
