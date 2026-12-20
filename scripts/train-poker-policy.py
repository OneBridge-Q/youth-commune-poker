"""Train a tiny policy on counterfactual regrets in abstract betting games.
Run with OPENBLAS_NUM_THREADS=1 python scripts/train-poker-policy.py
Only numpy is needed. No hand histories, member records, or network access.
"""
from pathlib import Path
import json
import numpy as np

RNG = np.random.default_rng(20261220)
BINS, STEPS = 41, 96
GRID = ((np.arange(BINS) + .5) / BINS).astype('f')
OUTPUT = Path(__file__).resolve().parents[1] / 'miniprogram/pages/poker-practice/policy-weights.js'


def solve(batch):
    # Normalize the pot after a call to one. Player A may fold, check/call,
    # or choose a size. B (the strongest remaining rival in the abstraction)
    # responds to each size without knowing A's private strength bucket.
    street = RNG.integers(4, size=batch)
    n = RNG.choice([1, 2, 3, 4, 5, 6, 7, 8], size=batch, p=[.45,.17,.1,.08,.05,.05,.05,.05])
    facing = RNG.random(batch) < .64
    cost = np.where(facing, RNG.uniform(.015, .51, batch), 0.)
    stack = np.exp(RNG.uniform(-2.5, 3.7, batch))
    wet = RNG.random(batch)
    position = RNG.random(batch)
    sizes = np.where((street == 0)[:,None], [.50, .75, 1.05], [.33, .68, 1.10])
    sizes = np.minimum(sizes, stack[:,None]).astype('f')
    # The remaining streets add showdown uncertainty. Noisy showdown matrix
    # is a surrogate for runouts, not a full hold'em solver.
    sigma = np.choose(street, [.225, .099, .049, .002]) * (.7 + .6 * wet)
    other = GRID[None,:] ** (1 / n[:,None])
    win = (1 / (1 + np.exp(np.clip((other[:,None,:] - GRID[None,:,None]) /
                                   sigma[:,None,None], -50, 50)))).astype('f')
    eq = win.mean(axis=2)
    # Discount unrealized equity with streets left and action behind.
    discount = (np.choose(street, [.105,.07,.035,0]) * (.5 + position)
                * np.minimum(1., stack * 1.8)).astype('f')
    passive = eq * (1 - discount[:,None]) - cost[:,None]
    # A's utility when called, relative to winning uncontested. The opponent
    # maximizes its negative, reaching a separate information set per size.
    delta = ((1 + 2*sizes[:, :,None,None]) * win[:,None,:,:]
             - sizes[:,:,None,None] - 1).astype('f')
    # The defender may also re-raise up to 0.8 pot, in which case A
    # has a new information set (knows size, still does not know B's cards).
    back = np.minimum(stack[:,None], sizes + .8 * (1 + 2*sizes)).astype('f')
    after = ((1 + 2*back[:,:,None,None])*win[:,None,:,:]
             - back[:,:,None,None] + sizes[:,:,None,None]).astype('f')
    lose = -(1+sizes[:,:,None])
    allowed = np.ones((batch, 5, 1), dtype='f')
    allowed[:,0,0] = facing
    allowed[:,3:,0] = np.diff(sizes, axis=1) > .001
    defend_mask = np.ones((batch, 3, 3, 1), dtype='f')
    defend_mask[:,:,2,0] = back > sizes + .001
    regrets = np.zeros((batch,5,BINS), dtype='f')
    defense = np.zeros((batch,3,3,BINS), dtype='f')
    last = np.zeros((batch,3,2,BINS), dtype='f')
    avg = np.zeros_like(regrets)
    values = np.zeros_like(regrets)
    values[:,1] = passive
    rival = np.zeros_like(defense)
    for t in range(1, STEPS+1):
        strategy = (regrets + 1e-7) * allowed
        strategy /= strategy.sum(axis=1, keepdims=True)
        respond = (defense + 1e-7) * defend_mask
        respond /= respond.sum(axis=2, keepdims=True)
        final_call = (last[:,:,1] + 1e-7) / (last.sum(axis=2) + 2e-7)
        reraise = respond[:,:,2]
        extra = (after @ reraise[:,:,:,None])[...,0] / BINS
        values[:,2:] = (1 - cost[:,None,None] + (delta @ respond[:,:,1,:,None])[...,0] / BINS
                        + lose * reraise.mean(axis=2,keepdims=True) + final_call*extra)
        reach = strategy[:,2:]
        rival[:,:,1] = -(reach[:,:,None,:] @ delta)[:,:,0,:] / BINS
        rival[:,:,2] = (-lose * reach.mean(axis=2,keepdims=True)
                        - ((reach*final_call)[:,:,None,:] @ after)[:,:,0,:] / BINS)
        regrets += values - (strategy * values).sum(axis=1, keepdims=True)
        defense += rival - (rival * respond).sum(axis=2, keepdims=True)
        last[:,:,0] -= final_call * extra
        last[:,:,1] += (1 - final_call) * extra
        np.maximum(regrets, 0, out=regrets)
        np.maximum(defense, 0, out=defense)
        np.maximum(last, 0, out=last)
        avg += t * strategy
    # Input scaling here must match policy.js.
    cols = [eq, np.sqrt(eq), eq - cost[:,None], cost[:,None]*2,
            facing[:,None], np.log1p(stack[:,None])/4, (1/n)[:,None],
            position[:,None], wet[:,None]]
    cols.extend((street==s)[:,None] for s in range(4))
    x = np.stack(np.broadcast_arrays(*cols), axis=-1).reshape(-1,len(cols))
    y = (avg / avg.sum(axis=1, keepdims=True)).transpose(0,2,1).reshape(-1,5)
    return x.astype('f'), y


def propagate(x, params):
    a = np.maximum(x @ params[0] + params[1], 0)
    b = np.maximum(a @ params[2] + params[3], 0)
    z = b @ params[4] + params[5]
    z = np.exp(z - z.max(axis=1, keepdims=True))
    return a, b, z / z.sum(axis=1, keepdims=True)


def train(x, y, vx, vy):
    params = []
    for k,h in [(x.shape[1],40), (40,32), (32,5)]:
        params.extend([RNG.normal(0,np.sqrt(2/k),(k,h)).astype('f'), np.zeros(h, dtype='f')])
    m = [np.zeros_like(p) for p in params]
    v = [np.zeros_like(p) for p in params]
    step = 0
    best_loss = np.inf
    for epoch in range(48):
        order = RNG.permutation(len(x))
        for i in range(0,len(order),512):
            ids = order[i:i+512]
            obs = x[ids]
            a,b,out = propagate(obs,params)
            g = (out - y[ids]) / len(ids)
            db = (g @ params[4].T) * (b > 0)
            da = (db @ params[2].T) * (a > 0)
            gradients = [obs.T@da,da.sum(0),a.T@db,db.sum(0),b.T@g,g.sum(0)]
            step += 1
            lr = (.003 if epoch<30 else .0008 if epoch<42 else .0003)
            scale = lr * np.sqrt(1-.999**step)/(1-.9**step)
            for j,(p,grad) in enumerate(zip(params, gradients)):
                m[j] = .9*m[j]+.1*grad
                v[j] = .999*v[j]+.001*grad**2
                p -= scale*m[j]/(np.sqrt(v[j])+1e-8)
        pred = propagate(vx,params)[2]
        loss = -(vy*np.log(pred+1e-9)).sum(1).mean()
        if loss < best_loss:
            best_loss = loss
            best = [p.copy() for p in params]
        if epoch%5==0 or epoch==47:
            print('epoch',epoch+1,'validation CE',loss, 'top choice agreement',
                  (vy.argmax(1)==pred.argmax(1)).mean(), flush=True)
    return best


if __name__ == '__main__':
    x,y = map(np.concatenate, zip(*(solve(64) for i in range(96))))
    vx,vy = solve(256)
    print('train',x.shape,'validation',vx.shape,'mean actions',y.mean(0),flush=True)
    params = train(x,y,vx,vy)
    quantized = [p.astype(float).round(6).tolist() for p in params]
    pred = propagate(vx, [np.array(p) for p in quantized])[2]
    print('validation mean total variation',np.abs(vy-pred).sum(1).mean()/2,
          'top choice agreement', (vy.argmax(1)==pred.argmax(1)).mean(),flush=True)
    OUTPUT.write_text('// Generated by scripts/train-poker-policy.py. Seed 20261220.\n'
                      'module.exports = '+json.dumps(quantized,separators=(',',':'))+';\n')
