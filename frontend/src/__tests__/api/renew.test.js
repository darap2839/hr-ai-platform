import {afterEach,expect,it,vi} from 'vitest';
import {apiRequest,bindSession,setAuthToken} from '../../api/client';

afterEach(()=>{bindSession(null);setAuthToken(null);vi.unstubAllGlobals()});

it('обновляет токен и повторяет запрос ровно один раз при 401',async()=>{
  setAuthToken('first');
  const update=vi.fn(async time=>{if(time===-1)setAuthToken('second')});
  bindSession(update);
  const send=vi.fn().mockResolvedValueOnce({status:401})
    .mockResolvedValueOnce({status:200,ok:true,json:async()=>[]});
  vi.stubGlobal('fetch',send);
  await apiRequest('/api/engineering/compare',{headers:{Accept:'application/json'}});
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][1].headers.Authorization).toBe('Bearer second');
  expect(update.mock.calls).toEqual([[45],[-1]]);
});
it('не повторяет запрос без прав',async()=>{
  const send=vi.fn().mockResolvedValue({status:403,ok:false,json:async()=>({})});
  vi.stubGlobal('fetch',send);
  bindSession(async()=>{});
  await expect(apiRequest('/api/research')).rejects.toMatchObject({status:403});
  expect(send).toHaveBeenCalledTimes(1);
});
