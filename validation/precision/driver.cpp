// Compile once for each Yosys elaboration. The top-level implementation is
// generated from the original RTL, without a behavioral replacement.
#include <algorithm>
#include <cmath>
#include <cstdint>
#include "design.cc"

#ifdef _WIN32
#define ENTRY extern "C" __declspec(dllexport)
#else
#define ENTRY extern "C"
#endif
using device = cxxrtl_design::p_lanescope__pam4__equalizer;
using u32 = std::uint32_t;
using u64 = std::uint64_t;
using i64 = std::int64_t;
constexpr int width = FRACTION;
static_assert(width>=1 && width<=15);
constexpr int start=128, payload=640, stop=2688;
constexpr int gray[]={0,1,3,2}, bits[]={0,1,1,2};

struct Expected {
    int equalized=0, level=0, label=0, wrong=0;
    bool valid=false, limited=false;
    int past[4]{}, prev[2]{};
    u32 accepted=0, bad=0, errors=0;
    void accept(int sample, int tx, const int* taps) {
        valid=true;
        for(int j=3;j>0;--j) past[j]=past[j-1];
        past[0]=sample;
        i64 a=0;
        for(int j=0;j<4;++j) a+=i64(past[j])*taps[j];
        for(int j=0;j<2;++j) a-=i64(prev[j])*taps[j+4];
        // Binary denominator and a 40-bit accumulator are exact in binary64.
        int y=int(std::round(std::ldexp(double(a),-width)));
        equalized=std::clamp(y,-131072,131071);
        limited=y!=equalized;
        int region=int(equalized>=-512)+int(equalized>=0)+int(equalized>=512);
        label=gray[region];
        level=region*512-768;
        prev[1]=prev[0];
        prev[0]=level;
        wrong=bits[label^tx];
        ++accepted;
        bad+=wrong!=0;
        errors+=wrong;
    }
    bool matches(const device& top) const {
        return top.p_out__valid.get<bool>()==valid &&
            top.p_out__equalized.get<u32>()==(u32(equalized)&0x3ffff) &&
            top.p_out__level.get<u32>()==(u32(level)&0xffff) &&
            top.p_out__gray.get<int>()==label &&
            top.p_out__bit__errors.get<int>()==wrong &&
            top.p_out__symbol__error.get<bool>()==(wrong!=0) &&
            top.p_out__arithmetic__saturated.get<bool>()==limited &&
            top.p_out__accepted__count.get<u32>()==accepted &&
            top.p_out__symbol__error__count.get<u32>()==bad &&
            top.p_out__bit__error__count.get<u32>()==errors;
    }
};

void clock_edge(device& top,bool high){
    top.p_clk.set(high);
    top.step();
}

ENTRY int exercise(u32 frame,const double* adc,const double* symbols,const double* weights,int* out){
    device top;
    Expected ref;
    int taps[6],clipped=0,stalls=0,limited=0,errors=0;
    u64 ffe=0,dfe=0;
    for(int i=0;i<6;++i){
        int x=int(std::round(std::ldexp(weights[i],width)));
        taps[i]=std::clamp(x,-32768,32767);
        clipped+=taps[i]!=x;
        const u64 v=std::uint16_t(taps[i]);
        if(i<4) ffe|=v<<(16*i);
        else dfe|=v<<(16*(i-4));
    }
    top.p_in__ffe__taps.set(ffe);
    top.p_in__dfe__taps.set(u32(dfe));
    top.p_rst__n.set(false);
    top.p_in__valid.set(false);
    top.p_out__ready.set(true);
    clock_edge(top,false);
    clock_edge(top,true);
    if(!ref.matches(top)) return -1;
    top.p_rst__n.set(true);
    top.p_in__valid.set(true);
    u32 tick=frame%113;
    for(int i=start;i<stop;){
        int x=std::clamp(int(std::round(adc[i+1]*256)),-32768,32767);
        int truth=gray[(int(symbols[i])+3)/2];
        top.p_in__sample.set(std::uint16_t(x));
        top.p_in__reference__gray.set(u32(truth));
        bool ready=tick%113>=3 && tick%37!=9;
        ++tick;
        top.p_out__ready.set(ready);
        clock_edge(top,false);
        const bool take=!ref.valid||ready;
        if(top.p_in__ready.get<bool>()!=take) return -2;
        clock_edge(top,true);
        if(take) ref.accept(x,truth,taps);
        else ++stalls;
        if(!ref.matches(top)) return i;
        if(take){
            if(i>=payload){
                errors+=top.p_out__bit__errors.get<int>();
                limited+=top.p_out__arithmetic__saturated.get<bool>();
            }
            ++i;
        }
    }
    top.p_in__valid.set(false);
    top.p_out__ready.set(true);
    clock_edge(top,false);
    clock_edge(top,true);
    ref.valid=false;
    ref.equalized=ref.level=ref.label=ref.wrong=0;
    ref.limited=false;
    if(!ref.matches(top)) return -3;
    out[0]=errors;
    out[1]=clipped;
    out[2]=limited;
    out[3]=stalls;
    out[4]=int(ref.accepted);
    out[5]=width;
    return 0;
}
