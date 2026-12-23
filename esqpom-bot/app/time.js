export const offset=env=>Number(env.BRANCH_UTC??3)
export const zone=env=>'UTC'+(offset(env)>=0?'+':'')+offset(env)
