using FUD.DTOs.Facilities.News;
using FUD.Models;
using FUD.Repositories.Interfaces.Facilities;
using Microsoft.EntityFrameworkCore;

namespace FUD.Repositories.Facilities
{
    public class NewsRepository : INewsRepository
    {
        private readonly FudContext _context;

        public NewsRepository(FudContext context)
        {
            _context = context;
        }

        public async Task<(IEnumerable<News> Items, int TotalCount)> GetAllAsync(NewsQueryDto query)
        {
            var q = _context.News
                .Include(n => n.Author)
                    .ThenInclude(m => m.User)
                .AsQueryable();

            if (!string.IsNullOrWhiteSpace(query.Search))
            {
                var s = query.Search.Trim().ToLower();
                q = q.Where(n => n.Title.ToLower().Contains(s) || n.Content.ToLower().Contains(s));
            }

            if (!string.IsNullOrWhiteSpace(query.Status) && query.Status != "All")
            {
                q = q.Where(n => n.Status == query.Status);
            }

            if (!string.IsNullOrWhiteSpace(query.Category) && query.Category != "All")
            {
                q = q.Where(n => n.Category == query.Category);
            }

            var totalCount = await q.CountAsync();

            var items = await q
                .OrderByDescending(n => n.Id)
                .Skip((query.Page - 1) * query.PageSize)
                .Take(query.PageSize)
                .ToListAsync();

            return (items, totalCount);
        }

        public async Task<News?> GetByIdAsync(int id)
        {
            return await _context.News
                .Include(n => n.Author)
                    .ThenInclude(m => m.User)
                .FirstOrDefaultAsync(n => n.Id == id);
        }

        public async Task<IEnumerable<News>> GetPublishedAsync()
        {
            return await _context.News
                .Include(n => n.Author)
                    .ThenInclude(m => m.User)
                .Where(n => n.Status == "Published")
                .OrderByDescending(n => n.PublishedTime)
                .ToListAsync();
        }

        public async Task<News> AddAsync(News news)
        {
            await _context.News.AddAsync(news);
            await _context.SaveChangesAsync();
            return news;
        }

        public async Task UpdateAsync(News news)
        {
            _context.News.Update(news);
            await _context.SaveChangesAsync();
        }

        public async Task DeleteAsync(int id)
        {
            var news = await _context.News.FirstOrDefaultAsync(n => n.Id == id);
            if (news != null)
            {
                _context.News.Remove(news);
                await _context.SaveChangesAsync();
            }
        }
    }
}

