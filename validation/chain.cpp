// Independent full stationary and regenerative calculations for a PAM4 feedback receiver.
// Compile with a C++17 compiler, optimizations enabled, without fast-math.
#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <ctime>
#include <iomanip>
#include <iostream>
#include <limits>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif
using Clock=std::chrono::steady_clock;
using U=std::uint64_t;
constexpr double limit=1e-3;
using Row=std::array<double,7>;
using Table=std::array<Row,7>;
struct Random {
    U s;
    double next(){
        U z=(s+=0x9e3779b97f4a7c15ULL);
        z=(z^(z>>30))*0xbf58476d1ce4e5b9ULL;
        z=(z^(z>>27))*0x94d049bb133111ebULL;
        return double((z^(z>>31))>>11)*0x1p-53;
    }
};
struct Link {
    double gain,tap,sigma,bias,b[3];
    explicit Link(U seed){
        Random r{seed};
        gain=0.9+0.2*r.next();
        tap=0.05+0.93*r.next();
        sigma=0.18+0.34*r.next();
        bias=0.5*r.next()-0.25;
        for(int j=0;j<3;j++)b[j]=2*(j-1)+0.36*r.next()-0.18;
    }
};
struct Result {
    U seed=0;
    double raw=0,ideal=0,ber=0,ser=0,burst=0,tail=0,delta=0,mass=0,residual=0;
};
static void demand(bool ok){if(!ok)throw std::runtime_error("Markov invariant violated");}
static double noise(double x){return 0.5*std::erfc(x*0.7071067811865475244);}
static Row solve(Table a,Row b,int n){
    // Partial pivoting, back-substitution. No explicit inverse.
    for(int i=0;i<n;i++){
        int p=i;
        for(int k=i+1;k<n;k++)if(std::abs(a[k][i])>std::abs(a[p][i]))p=k;
        demand(std::abs(a[p][i])>1e-11);
        if(i!=p){std::swap(a[p],a[i]);std::swap(b[p],b[i]);}
        for(int k=i+1;k<n;k++){
            double f=a[k][i]/a[i][i];
            for(int j=i+1;j<n;j++)a[k][j]-=f*a[i][j];
            b[k]-=f*b[i];
        }
    }
    for(int i=n-1;i>=0;i--){
        for(int j=i+1;j<n;j++)b[i]-=a[i][j]*b[j];
        b[i]/=a[i][i];
    }
    return b;
}
static Result trial(U seed){
    Link q(seed);
    Result r;
    r.seed=seed;
    // Row i tracks (previous decision - previous symbol)/2 = i-3.
    constexpr int gray[4]={0,1,3,2};
    Table P{};
    Row loss{};
    for(int k=0;k<11;k++){
        double shift=q.bias+q.tap*(k<7?2*(3-k):2*(k-7)-3);
        double penalty=0;
        for(int x=0;x<4;x++){
            double u=q.gain*(2*x-3)+shift;
            double t[3],v[3];
            for(int j=0;j<3;j++){
                t[j]=(q.b[j]-u)/q.sigma;
                v[j]=noise(std::abs(t[j]));
            }
            // Subtract on the smaller tail for intervals far from the mean.
            double f[4]={t[0]<0?v[0]:1-v[0],0,0,t[2]<0?1-v[2]:v[2]};
            for(int j=0;j<2;j++)f[j+1]=t[j+1]<=0?v[j+1]-v[j]:
                (t[j]>=0?v[j]-v[j+1]:1-v[j]-v[j+1]);
            for(int y=0;y<4;y++){
                double p=f[y]*0.25;
                demand(p>=-1e-15 && p<=0.250000000000001);
                if(k<7)P[k][3+y-x]+=p;
                int z=gray[x]^gray[y];
                penalty+=p*((z&1)+(z>>1))*0.5;
            }
        }
        if(k<7)loss[k]=penalty;else r.raw+=penalty*0.25;
    }
    Table a{};
    Row rhs{};
    for(int i=0;i<7;i++){
        double s=0;
        for(int j=0;j<7;j++){a[j][i]=P[i][j]-(i==j);s+=P[i][j];}
        r.mass=std::max(r.mass,std::abs(1-s));
        a[3][i]=1;
    }
    rhs[3]=1;
    Row pi=solve(a,rhs,7);
    for(int i=0;i<7;i++){
        demand(pi[i]>=-2e-14 && pi[i]<=1.00000000000002);
        double s=0;
        for(int j=0;j<7;j++)s+=pi[j]*P[j][i];
        r.residual=std::max(r.residual,std::abs(s-pi[i]));
        r.ber+=pi[i]*loss[i];
        if(i!=3)r.ser+=pi[i];
    }
    r.ideal=loss[3];
    // Renewal cycles begin in the correct state. Count error-symbol visits before return.
    constexpr int e[6]={0,1,2,4,5,6};
    Table m{};
    Row start{};
    double p0=0;
    for(int i=0;i<6;i++){
        for(int j=0;j<6;j++)m[i][j]=(i==j)-P[e[j]][e[i]];
        start[i]=P[3][e[i]];
        p0+=start[i];
    }
    Row visits=solve(m,start,6);
    double duration=0,errors=loss[3];
    for(int i=0;i<6;i++){duration+=visits[i];errors+=visits[i]*loss[e[i]];}
    r.burst=duration/p0;
    r.delta=std::max(std::abs(errors/(1+duration)-r.ber),std::abs(duration/(1+duration)-r.ser));
    // P(length >= 8 | a new burst has started).
    for(int n=1;n<8;n++){
        Row next{};
        for(int i=0;i<6;i++)for(int j=0;j<6;j++)next[j]+=start[i]*P[e[i]][e[j]];
        start=next;
    }
    for(int i=0;i<6;i++)r.tail+=start[i]/p0;
    demand(r.mass<1e-12 && r.delta<1e-11 && r.residual<1e-12 && p0>0);
    demand(r.ber>0 && r.ideal>0 && r.raw>0 && r.ser>=r.ber-1e-13 && r.ser<=2*r.ber+1e-13 &&
           r.burst>=1-1e-10 && r.burst<1e5 && r.tail>=0 && r.tail<=1+1e-12);
    return r;
}
struct Bucket {
    U n=0,optimistic=0,benefit=0,approved=0;
    double raw=0,ideal=0,ber=0,burst=0,tail=0;
    void put(const Result&r){
        n++;optimistic+=r.ideal<=limit && r.ber>limit;
        benefit+=r.ber<r.raw;approved+=r.ber<=limit;
        raw+=r.raw;ideal+=r.ideal;ber+=r.ber;burst+=r.burst;tail+=r.tail;
    }
};
struct Worker {
    U n=0; Bucket bins[10];
    Result last,worst,longest;
    double delta=0,mass=0,residual=0;
    bool failed=false;
    void run(U first,int stride,Clock::time_point until){
        try{
            do{
                for(int j=0;j<128;j++){
                    U seed=first+n*stride;
                    Result r=trial(seed);
                    double tap=Link(seed).tap;
                    bins[int(tap*10)].put(r);
                    if(!n||r.ber/r.ideal>worst.ber/worst.ideal)worst=r;
                    if(!n||r.burst>longest.burst)longest=r;
                    delta=std::max(delta,r.delta);mass=std::max(mass,r.mass);
                    residual=std::max(residual,r.residual);
                    n++;last=r;
                }
            }while(Clock::now()<until);
        }catch(...){failed=true;}
    }
};
static void print(const Result&r){
    std::cout<<"{\"seed\":"<<r.seed<<",\"raw\":"<<r.raw<<",\"ideal\":"<<r.ideal
      <<",\"ber\":"<<r.ber<<",\"ser\":"<<r.ser<<",\"burst\":"<<r.burst<<",\"tail\":"<<r.tail
      <<",\"delta\":"<<r.delta<<",\"mass\":"<<r.mass<<",\"residual\":"<<r.residual<<"}";
}
static double cpu(){
#ifdef _WIN32
    FILETIME c,e,k,u;
    demand(GetProcessTimes(GetCurrentProcess(),&c,&e,&k,&u));
    return ((U(k.dwHighDateTime)<<32)+k.dwLowDateTime+(U(u.dwHighDateTime)<<32)+u.dwLowDateTime)*1e-7;
#else
    return double(std::clock())/CLOCKS_PER_SEC;
#endif
}
int main(int argc,char** argv){
    std::cout<<std::setprecision(17);
    if(argc==3 && std::string(argv[1])=="case"){print(trial(std::stoull(argv[2])));return 0;}
    if(argc!=4)return 2;
    int secs=std::stoi(argv[1]),n=std::stoi(argv[2]);
    U first=std::stoull(argv[3]);
    if(secs<1||secs>86400||n<1||n>16||first>1000000000000ULL)return 2;
    std::vector<Worker> w(n);
    auto t0=Clock::now();
    for(int sec=std::min(60,secs);;sec=std::min(sec+60,secs)){
        std::vector<std::thread> pool;
        for(int j=0;j<n;j++)pool.emplace_back(&Worker::run,&w[j],first+j,n,t0+std::chrono::seconds(sec));
        for(auto &t:pool)t.join();
        std::cout<<"{\"seconds\":"<<sec<<",\"elapsed\":"<<std::chrono::duration<double>(Clock::now()-t0).count()
                 <<",\"cpu\":"<<cpu()<<",\"workers\":[";
        for(int j=0;j<n;j++){
            auto &x=w[j];
            if(x.failed)return 3;
            if(j)std::cout<<",";
            std::cout<<"{\"count\":"<<x.n<<",\"delta\":"<<x.delta<<",\"mass\":"<<x.mass
                     <<",\"residual\":"<<x.residual<<",\"last\":";
            print(x.last);std::cout<<",\"worst\":";print(x.worst);std::cout<<",\"longest\":";print(x.longest);
            std::cout<<",\"bins\":[";
            for(int i=0;i<10;i++){
                const auto& b=x.bins[i];
                if(i)std::cout<<",";
                std::cout<<"["<<b.n<<","<<b.optimistic<<","<<b.benefit<<","<<b.approved<<","<<b.raw<<","<<b.ideal<<","<<b.ber<<","<<b.burst<<","<<b.tail<<"]";
            }
            std::cout<<"]}";
        }
        std::cout<<"]}"<<std::endl;
        if(sec==secs)break;
    }
}
