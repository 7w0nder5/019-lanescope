// Independent signal generator and decision counters for the paired population.
// Thread-local inputs, no JS runtime. All buffers are supplied by population.py.
#include <array>
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <limits>
#include <vector>
#ifdef _WIN32
#define ABI extern "C" __declspec(dllexport)
#else
#define ABI extern "C"
#endif

namespace {
using u32=std::uint32_t;
using u64=std::uint64_t;
constexpr int start=128, payload=start+512, end=payload+2048, frame=end+128;
constexpr double tau=6.2831853071795864769;
struct Split {
    u64 seed;
    u64 next() {
        u64 n=seed+=0x9e3779b97f4a7c15ULL;
        n=(n^(n>>30))*0xbf58476d1ce4e5b9ULL;
        n=(n^(n>>27))*0x94d049bb133111ebULL;
        return n^(n>>31);
    }
};
u32 rotate(u32 x,int k){return (x<<k)|(x>>(32-k));}

struct Samples {
    u32 a,b,c,d;
    Samples(u64 seed,unsigned id) {
        Split gen{seed+(u64(id)<<32)};
        a=gen.next()>>32; b=gen.next()>>32; c=gen.next()>>32; d=gen.next()>>32;
    }
    double get(){
        const u32 x=rotate(5*b,7)*9,t=b<<9;
        c^=a; d^=b; b^=c; a^=d; c^=t; d=rotate(d,11);
        return (double(x)+.5)*0x1p-32;
    }
    void symbols(double* x,int n){
        for(int i=0;i<n;++i) x[i]=2*int(get()*4)-3;
    }
    void normal(double* x,int n) {
        for(int i=0;i<n;i+=2){
            const double r=std::sqrt(-2*std::log(get())),theta=get()*tau;
            x[i]=r*std::cos(theta); x[i+1]=r*std::sin(theta);
        }
    }
};

int indexOf(double x){return int(x>=-2)+int(x>=0)+int(x>=2);}
constexpr int binary[]={0,1,3,2};
constexpr int loss[]={0,1,1,2};
int wrong(int a,int b){return loss[binary[a]^binary[b]];}

int decode(const double* tx,const double* adc,const double* w,int fb,bool perfect,int* longest=nullptr){
    int errors=0,run=0;
    double prev[]={tx[payload-1],tx[payload-2],tx[payload-3]};
    for(int i=payload;i<end;++i){
        double v=0;
        for(int j=0;j<7;++j) v+=adc[i+3-j]*w[j];
        for(int j=0;j<fb;++j) v-=w[7+j]*prev[j];
        const int d=indexOf(v), n=wrong(d,indexOf(tx[i]));
        errors+=n;
        run=n?run+1:0;
        if(longest) *longest=std::max(run,*longest);
        prev[2]=prev[1]; prev[1]=prev[0]; prev[0]=perfect?tx[i]:2*d-3;
    }
    return errors;
}

int quantized(const double* tx,const double* adc,const double* w,int& clips){
    int tap[6]={},x[4]={},y[2]={},errors=0;
    for (int k=0;k<6;++k) {
        const int c=int(std::round(w[k]*16384));
        tap[k]=std::clamp(c,-32768,32767);
        clips+=int(c!=tap[k]);
    }
    for(int i=start;i<end;++i) {
        for(int j=3;j>0;--j) x[j]=x[j-1];
        x[0]=std::clamp(int(std::round(adc[i+1]*256)),-32768,32767);
        std::int64_t sum=0;
        for (int j=0;j<4;++j) sum+=std::int64_t(tap[j])*x[j];
        for (int j=0;j<2;++j) sum-=std::int64_t(tap[4+j])*y[j];
        const double scaled=std::clamp(std::round(double(sum)/16384),-131072.,131071.);
        const int now=indexOf(scaled/256);
        y[1]=y[0]; y[0]=(2*now-3)*256;
        if(i>=payload) errors+=wrong(indexOf(tx[i]),now);
    }
    return errors;
}

// State (a,b) contains the older and the more recent symbol indices.
// Incoming branches to (b,c) are grouped by destination. Unlike the web
// receiver this uses normalized likelihoods and ordinary sums for BCJR.
using State=std::array<double,16>;
bool normalize(State& x) {
    double s=0;
    for(double v:x) s+=v;
    if(!(s>0)||!std::isfinite(s)) return false;
    for(double& v:x) v/=s;
    return true;
}
bool sequence(const double* tx,const double* adc,const double* w,double variance,int& ml,int& map){
    constexpr int n=end-payload;
    std::vector<State> f(n+1);
    std::vector<std::array<double,64>> probability(n);
    std::vector<std::array<unsigned char,16>> prev(n);
    const int initial=4*indexOf(tx[payload-2])+indexOf(tx[payload-1]);
    f[0][initial]=1;
    State cost{};
    cost.fill(std::numeric_limits<double>::infinity());
    cost[initial]=0;
    double level[64];
    for(int a=0;a<4;++a) for(int b=0;b<4;++b) for(int c=0;c<4;++c)
        level[16*a+4*b+c]=w[8]*(2*a-3)+w[7]*(2*b-3)+2*c-3;
    for(int i=0;i<n;++i) {
        double x=0;
        for(int j=0;j<7;++j) x+=w[j]*adc[payload+i+3-j];
        State updated;
        updated.fill(std::numeric_limits<double>::infinity());
        for(int dest=0;dest<16;++dest) {
            for(int a=0;a<4;++a) {
                const int edge=16*a+dest,source=edge/4;
                const double diff=x-level[edge],d=diff*diff;
                if(updated[dest]>cost[source]+d) {
                    updated[dest]=cost[source]+d;
                    prev[i][dest]=static_cast<unsigned char>(source);
                }
                const double p=std::exp(-d/(2*variance));
                probability[i][edge]=p;
                f[i+1][dest]+=f[i][source]*p;
            }
        }
        if(!normalize(f[i+1])) return false;
        cost=updated;
    }
    int best=int(std::min_element(cost.begin(),cost.end())-cost.begin());
    State back;
    back.fill(1);
    for(int i=n-1;i>=0;--i) {
        int actual=indexOf(tx[i+payload]);
        ml+=wrong(actual,best%4);
        best=prev[i][best];
        double weight[4]={};
        State tmp{};
        for(int dest=0;dest<16;++dest) {
            weight[dest%4]+=f[i+1][dest]*back[dest];
            for(int a=0;a<4;++a) tmp[4*a+dest/4]+=back[dest]*probability[i][16*a+dest];
        }
        if(!normalize(tmp)||!(weight[0]+weight[1]+weight[2]+weight[3]>0)) return false;
        const int bits=2*int(weight[0]+weight[1]<weight[2]+weight[3])
            +int(weight[0]+weight[3]<weight[1]+weight[2]);
        map+=loss[bits^binary[actual]];
        back=tmp;
    }
    return true;
}
}

ABI void excite(int id,int replica,double* u,double* symbols,double* aggressor,double* noise,double* jitter) {
    Split parameters{700000000000ULL+u64(id)};
    for(int i=0;i<25;++i) u[i]=(parameters.next()>>11)*0x1p-53;
    const u64 seed=590000000+2*id+replica;
    Samples(seed,1).symbols(symbols,frame);
    Samples(seed,2).symbols(symbols+payload,end-payload);
    Samples(seed,3).symbols(aggressor,frame);
    Samples(seed,4).normal(noise,frame*16);
    Samples(seed,5).normal(jitter,frame);
    u[25]=Samples(seed,6).get();
}

ABI int count_errors(const double* symbols,const double* adc,const double* linear,const double* feedback,
                     const double* rls,const double* target,const double* hw,double variance,int* errors) {
    std::fill_n(errors,11,0);
    double nlms[10]={};
    for(int i=start;i<payload-3;++i) {
        double x[10],norm=.004,e=symbols[i];
        for(int k=0;k<7;++k) x[k]=adc[i+3-k];
        for(int k=0;k<3;++k) x[k+7]=-symbols[i-1-k];
        for(int k=0;k<10;++k) {
            norm+=x[k]*x[k];
            e-=x[k]*nlms[k];
        }
        for(int k=0;k<10;++k) nlms[k]+=.14*e*x[k]/norm;
    }
    for(int i=payload;i<end;++i) errors[0]+=wrong(indexOf(adc[i]),indexOf(symbols[i]));
    errors[1]=decode(symbols,adc,linear,0,false);
    errors[2]=decode(symbols,adc,feedback,3,false,errors+9);
    errors[3]=decode(symbols,adc,feedback,3,true);
    errors[4]=decode(symbols,adc,nlms,3,false);
    errors[5]=decode(symbols,adc,rls,3,false);
    errors[8]=quantized(symbols,adc,hw,errors[10]);
    return int(sequence(symbols,adc,target,variance,errors[6],errors[7]));
}
